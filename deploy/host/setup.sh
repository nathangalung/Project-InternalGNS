#!/usr/bin/env bash
# Provision an AlmaLinux 10 host.
# Idempotent, see docs/deploy_vps.md.
set -euo pipefail

ADMIN_USER=${ADMIN_USER:-sysadmin}
SSH_PORT=${SSH_PORT:-2222}
src=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)

die() {
  echo "setup: $*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || die "run as root"
# shellcheck source=/dev/null
. /etc/os-release
[[ " ${ID_LIKE:-} $ID " == *" rhel "* && "${VERSION_ID%%.*}" == 10 ]] || die "needs an EL 10 host"
[[ "$ADMIN_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "invalid ADMIN_USER"
[[ "$SSH_PORT" =~ ^[0-9]+$ ]] || die "invalid SSH_PORT"

dnf -y -q install podman firewalld container-selinux policycoreutils-python-utils dnf-automatic rsync
timedatectl set-timezone Asia/Jakarta

# SELinux off needs a relabel.
case $(getenforce) in
  Disabled)
    sed -i 's/^SELINUX=.*/SELINUX=permissive/' /etc/selinux/config
    grubby --update-kernel ALL --remove-args selinux
    touch /.autorelabel
    echo "setup: SELinux was disabled. Reboot (it relabels), then run this again."
    exit 0
    ;;
  Permissive)
    sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config
    setenforce 1
    ;;
esac

# Key-only admin from root's keys.
id "$ADMIN_USER" >/dev/null 2>&1 || useradd -m -G wheel "$ADMIN_USER"
home=$(getent passwd "$ADMIN_USER" | cut -d: -f6)
if [ ! -s "$home/.ssh/authorized_keys" ]; then
  [ -s /root/.ssh/authorized_keys ] || die "no SSH key for root or $ADMIN_USER"
  install -d -m 700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$home/.ssh"
  install -m 600 -o "$ADMIN_USER" -g "$ADMIN_USER" /root/.ssh/authorized_keys "$home/.ssh/authorized_keys"
fi
# deploy.sh runs sudo -n.
echo "$ADMIN_USER ALL=(ALL) NOPASSWD: ALL" >"/etc/sudoers.d/90-$ADMIN_USER"
chmod 440 "/etc/sudoers.d/90-$ADMIN_USER"
visudo -cq

semanage port -l | awk '$1 == "ssh_port_t"' | grep -qw "$SSH_PORT" ||
  semanage port -a -t ssh_port_t -p tcp "$SSH_PORT"
cat >/etc/ssh/sshd_config.d/10-hardening.conf <<EOF
Port $SSH_PORT
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
AllowUsers $ADMIN_USER
MaxAuthTries 3
X11Forwarding no
EOF
sshd -t
systemctl restart sshd

# Only SSH and the edge.
systemctl enable --now firewalld
firewall-cmd -q --permanent --add-service=http
firewall-cmd -q --permanent --add-service=https
firewall-cmd -q --permanent --add-port=443/udp
firewall-cmd -q --permanent --add-port="$SSH_PORT/tcp"
for svc in ssh cockpit dhcpv6-client; do
  firewall-cmd -q --permanent --remove-service="$svc"
done
firewall-cmd -q --reload

# Keep logs across reboots.
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=persistent\nSystemMaxUse=1G\n' >/etc/systemd/journald.conf.d/10-internalgns.conf
systemctl restart systemd-journald
journalctl --flush

# Security updates, no auto reboot.
sed -i 's/^upgrade_type.*/upgrade_type = security/; s/^apply_updates.*/apply_updates = yes/' /etc/dnf/automatic.conf
systemctl enable --now dnf-automatic.timer

# Stack files, env never overwritten.
install -d -m 755 /etc/containers/systemd /opt/internalgns-backup
install -d -m 700 /etc/internalgns /var/backups/internalgns
install -m 644 "$src"/deploy/quadlet/* /etc/containers/systemd/
install -m 644 "$src/deploy/caddy/Caddyfile" /etc/internalgns/Caddyfile
for f in postgres minio api caddy backup; do
  [ -e "/etc/internalgns/$f.env" ] || install -m 600 "$src/deploy/env/$f.env.example" "/etc/internalgns/$f.env"
done
install -m 755 "$src/scripts/backup.sh" "$src/scripts/restore.sh" /opt/internalgns-backup/
install -m 644 "$src/scripts/backup-lib.sh" /opt/internalgns-backup/
install -m 644 "$src"/deploy/systemd/* /etc/systemd/system/
restorecon -R /etc/containers/systemd /etc/internalgns /opt/internalgns-backup /var/backups/internalgns \
  /etc/systemd/system/internalgns-backup.* /etc/ssh/sshd_config.d
systemctl daemon-reload
systemctl enable --now internalgns-backup.timer

echo "setup: done. SSH is now $ADMIN_USER on port $SSH_PORT only."

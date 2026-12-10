package quotations

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	dbpkg "github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// ErrContactRole refuses an accepted contact change.
var ErrContactRole = errors.New("accepted quotation contact changed by a role that runs no PO")

// MsgContactRole says why.
const MsgContactRole = "Narahubung quotation yang sudah Disetujui hanya dapat diganti oleh Super Admin atau Kepala Operasional."

// MsgNotFound names a missing quotation.
const MsgNotFound = "Quotation tidak ditemukan. Muat ulang halaman."

// locked runs fn under the row lock.
func (r *Repo) locked(ctx context.Context, id int64, fn func(tx *Repo, status Status, version int32) error) error {
	b, ok := r.db.(dbpkg.TxBeginner)
	if !ok {
		return ErrNoTx
	}
	return dbpkg.WithTx(ctx, b, func(tx pgx.Tx) error {
		var status Status
		var version int32
		err := tx.QueryRow(ctx, r.store.Get("quotations.lock_status"), id).Scan(&status, &version)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("lock quotation: %w", err)
		}
		return fn(&Repo{db: tx, store: r.store}, status, version)
	})
}

// AtVersion runs fn at the seen version.
func (r *Repo) AtVersion(ctx context.Context, id int64, ifMatch int32, fn func(tx *Repo) error) error {
	return r.locked(ctx, id, func(tx *Repo, _ Status, version int32) error {
		if version != ifMatch {
			return ErrVersionMismatch
		}
		return fn(tx)
	})
}

// UpdateContactAs guards accepted contact changes.
func (r *Repo) UpdateContactAs(ctx context.Context, id, contactID, userID int64, managesPOs bool) error {
	return r.locked(ctx, id, func(tx *Repo, status Status, _ int32) error {
		if status == StatusAccepted && !managesPOs {
			return ErrContactRole
		}
		return tx.UpdateContact(ctx, id, contactID, userID)
	})
}

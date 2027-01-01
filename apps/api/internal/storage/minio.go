package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

var (
	ErrNotConfigured  = errors.New("storage: minio not configured")
	ErrObjectNotFound = errors.New("storage: object not found")
)

type Client struct {
	mc *minio.Client
}

type Config struct {
	Endpoint  string
	AccessKey string
	SecretKey string
	UseSSL    bool
}

// New connects and ensures every bucket exists.
func New(ctx context.Context, cfg Config) (*Client, error) {
	if cfg.AccessKey == "" || cfg.SecretKey == "" {
		return nil, ErrNotConfigured
	}
	mc, err := minio.New(cfg.Endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, ""),
		Secure: cfg.UseSSL,
	})
	if err != nil {
		return nil, fmt.Errorf("storage: new client: %w", err)
	}
	for _, b := range AllBuckets {
		exists, err := mc.BucketExists(ctx, b)
		if err != nil {
			return nil, fmt.Errorf("storage: bucket exists check %q: %w", b, err)
		}
		if exists {
			continue
		}
		if err := mc.MakeBucket(ctx, b, minio.MakeBucketOptions{}); err != nil {
			return nil, fmt.Errorf("storage: make bucket %q: %w", b, err)
		}
	}

	return &Client{mc: mc}, nil
}

// putPartSize bounds an upload part's memory.
const putPartSize = 16 << 20

// PutObject streams an object in server-side.
func (c *Client) PutObject(ctx context.Context, bucket, objectKey string, r io.Reader, size int64, contentType string) error {
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	_, err := c.mc.PutObject(ctx, bucket, objectKey, r, size,
		minio.PutObjectOptions{ContentType: contentType, PartSize: putPartSize})
	if err != nil {
		return fmt.Errorf("storage: put object: %w", err)
	}
	return nil
}

// GetObject opens an object stream, caller closes.
func (c *Client) GetObject(ctx context.Context, bucket, objectKey string) (io.ReadCloser, string, int64, error) {
	obj, err := c.mc.GetObject(ctx, bucket, objectKey, minio.GetObjectOptions{})
	if err != nil {
		return nil, "", 0, fmt.Errorf("storage: get object: %w", err)
	}
	stat, err := obj.Stat()
	if err != nil {
		_ = obj.Close()
		if minio.ToErrorResponse(err).Code == "NoSuchKey" {
			return nil, "", 0, ErrObjectNotFound
		}
		return nil, "", 0, fmt.Errorf("storage: stat object: %w", err)
	}
	return obj, stat.ContentType, stat.Size, nil
}

// ObjectExists lets PUT refuse replacing objects.
func (c *Client) ObjectExists(ctx context.Context, bucket, objectKey string) (bool, error) {
	_, err := c.mc.StatObject(ctx, bucket, objectKey, minio.StatObjectOptions{})
	if err == nil {
		return true, nil
	}
	switch minio.ToErrorResponse(err).Code {
	case "NoSuchKey", "NoSuchBucket":
		return false, nil
	}
	return false, fmt.Errorf("storage: stat %q/%q: %w", bucket, objectKey, err)
}

// objectPath builds the API-relative proxy path.
func objectPath(bucket, objectKey string) string {
	v := url.Values{}
	v.Set("bucket", bucket)
	v.Set("key", objectKey)
	return "/storage/object?" + v.Encode()
}

// PresignPut returns the proxy upload path.
func (c *Client) PresignPut(_ context.Context, bucket, objectKey string, _ time.Duration) string {
	return objectPath(bucket, objectKey)
}

// PresignGet returns the proxy download path.
func (c *Client) PresignGet(_ context.Context, bucket, objectKey string, _ time.Duration) string {
	return objectPath(bucket, objectKey)
}

// StoredObject is the metadata the sweeper uses.
type StoredObject struct {
	Key          string
	LastModified time.Time
	Size         int64
}

// ListObjects returns every key, walking recursively.
func (c *Client) ListObjects(ctx context.Context, bucket string) ([]StoredObject, error) {
	var out []StoredObject
	for obj := range c.mc.ListObjects(ctx, bucket, minio.ListObjectsOptions{Recursive: true}) {
		if obj.Err != nil {
			return nil, fmt.Errorf("storage: list %q: %w", bucket, obj.Err)
		}
		out = append(out, StoredObject{
			Key:          obj.Key,
			LastModified: obj.LastModified,
			Size:         obj.Size,
		})
	}
	return out, nil
}

// RemoveObject deletes a key, missing is fine.
func (c *Client) RemoveObject(ctx context.Context, bucket, key string) error {
	if err := c.mc.RemoveObject(ctx, bucket, key, minio.RemoveObjectOptions{}); err != nil {
		return fmt.Errorf("storage: remove %q/%q: %w", bucket, key, err)
	}
	return nil
}

// OwnerFolder is a record's folder, optionally sub.
func OwnerFolder(prefix string, id int64, sub string) string {
	return path.Join(prefix, strconv.FormatInt(id, 10), sub) + "/"
}

// BuildFolderKey stamps a folder key.
func BuildFolderKey(folder, fileName string) string {
	// Nanoseconds keep repeated names on distinct keys.
	return folder + fmt.Sprintf("%d-%s", time.Now().UTC().UnixNano(), sanitizeFileName(fileName))
}

// maxKeyName leaves the stamp room.
const maxKeyName = 200

func sanitizeFileName(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "file"
	}
	// Strip path separators a client might inject.
	s = strings.ReplaceAll(s, "\\", "/")
	s = path.Base(s)
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z',
			r >= 'A' && r <= 'Z',
			r >= '0' && r <= '9',
			r == '.', r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteRune('_')
		}
	}
	out := b.String()
	if out == "" {
		return "file"
	}
	// The store caps names (255).
	if ext := path.Ext(out); len(out) > maxKeyName && len(ext) < maxKeyName {
		out = out[:maxKeyName-len(ext)] + ext
	}
	return out
}

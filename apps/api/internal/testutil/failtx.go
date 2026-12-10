package testutil

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// TxExec runs statements and transactions.
type TxExec interface {
	db.Executor
	db.TxBeginner
}

// FailAtTx fails the FailAt-th transaction statement.
type FailAtTx struct {
	Inner  TxExec
	FailAt int
}

func (f FailAtTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return f.Inner.Query(ctx, sql, args...)
}

func (f FailAtTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return f.Inner.QueryRow(ctx, sql, args...)
}

func (f FailAtTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return f.Inner.Exec(ctx, sql, args...)
}

func (f FailAtTx) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := f.Inner.Begin(ctx)
	if err != nil {
		return nil, err
	}
	return &failingTx{Tx: tx, failAt: f.FailAt}, nil
}

// failingTx counts its statements.
type failingTx struct {
	pgx.Tx
	failAt int
	n      int
}

func (t *failingTx) fails() bool {
	t.n++
	return t.n == t.failAt
}

func (t *failingTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if t.fails() {
		return nil, ErrFake
	}
	return t.Tx.Query(ctx, sql, args...)
}

func (t *failingTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if t.fails() {
		return fakeRow{}
	}
	return t.Tx.QueryRow(ctx, sql, args...)
}

func (t *failingTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if t.fails() {
		return pgconn.CommandTag{}, ErrFake
	}
	return t.Tx.Exec(ctx, sql, args...)
}

// FailBegin fails every call, Begin included.
type FailBegin struct {
	FakeExec
	FakeBeginner
}

# Splitpot

Shared expenses for a group: record who paid, split the cost, and see who owes whom.
A small Express + TypeScript server with a static web UI and a JSON data file.

## Requirements

Node.js 22 or newer.

## Getting started

```bash
npm ci
npm run build
npm start -- --host 127.0.0.1 --port 8000 --data splitpot.json
```

Then open http://127.0.0.1:8000.

Options: `--host HOST` (default `127.0.0.1`), `--port PORT` (default `8000`),
`--data FILE` (default `splitpot.json`, created when missing), `--help`.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | liveness check |
| GET, POST | `/api/people` | list / add people |
| DELETE | `/api/people/:id` | remove a person |
| GET, POST | `/api/expenses` | list / add expenses |
| DELETE | `/api/expenses/:id` | remove an expense |
| GET, POST | `/api/payments` | list / record settle-up payments |
| DELETE | `/api/payments/:id` | remove a payment |
| GET | `/api/balances` | net balance per person |
| GET | `/api/settlement` | suggested payments to settle up |

## Tests

```bash
npm test
```

# ai-trading

A trading system built one chapter at a time, with a hands-on book that explains the system design behind each piece. The chapters follow *Intelligent Markets: Building AI-Driven Algorithmic Trading Systems from First Principles to Production*; the code is written fresh.

Start with the book: [book/index.md](book/index.md).

| Folder | Language | Job |
|---|---|---|
| [services/](services/) | TypeScript, Node 22 | Talks to the outside world: market data APIs, live streams, later brokers |
| [research/](research/) | Python 3.12 | Works on stored data: quality checks, features, later strategies and models |
| [contracts/](contracts/) | JSON | File formats both halves agree on |
| [book/](book/) | Markdown | The book, one folder per chapter, with diagrams |
| `data/lake/` | Parquet | Created by the commands; not committed |

## Quick start

```bash
cp .env.example .env                 # add your free Alpaca key and secret
cd services && npm install
npm run fetch-bars -- --symbols AAPL,MSFT,SPY --start 2020-01-01
cd ../research && uv sync --all-groups
uv run python -m research.cli.build_features --source alpaca-sip --interval 1d
```

## Checks

```bash
cd services && npm test && npm run typecheck
cd research && uv run pytest
```

## Read the book as a website

```bash
uv run --project research mkdocs serve -a 127.0.0.1:8001
```

Diagrams are made with archify. On Windows, run archify with Node 20: under Node 22.15 its `finalize` step fails a file-identity check. The project code itself runs on Node 22.

# Building a trading system, hands on

This book walks through building an AI-assisted trading system from scratch, one chapter at a time. Each chapter adds a working piece to the code in this repository and explains the system design behind it: why the pieces are split the way they are, what goes wrong in real use, and how the code guards against it.

You don't need to know anything about trading. Every market term is explained the first time it appears, and each chapter stands on its own, so you can learn everything from it without another book. You do need to be comfortable reading code; the examples are in TypeScript and Python.

## How it relates to *Intelligent Markets*

The order of topics follows the book *Intelligent Markets: Building AI-Driven Algorithmic Trading Systems from First Principles to Production*, but this book numbers its own chapters and doesn't depend on it. That book's first two chapters (market structure and statistics) have no code, so they have no chapter here. The ideas you need from them, such as the bid, the ask and fat tails, are explained where they come up. The table shows which of its chapters each one covers, in case you want to read both.

The code here is written fresh rather than copied from that book.

| Chapter | What you build | *Intelligent Markets* chapter | Status |
|---|---|---|---|
| [1. Market data](01-market-data/index.md) | Download, stream, store, check and enrich price data | 3 | Done |
| 2. Strategies | Turn features into buy and sell signals | 4 | Next |

## The two halves of the code

| Folder | Language | Job |
|---|---|---|
| `services/` | TypeScript on Node 22 | Talks to the outside world: market data APIs now, brokers and live trading later |
| `research/` | Python 3.12 | Works on stored data: cleaning, features, and later strategies, models and backtests |
| `contracts/` | JSON | The file formats both halves agree on |
| `book/` | Markdown | This book. Each chapter folder holds its text, images and diagram sources |

Chapter 1 explains why the system is split this way.

## Setting up once

You need Node 22 or newer, Python 3.12 with [uv](https://docs.astral.sh/uv/), and a free [Alpaca](https://alpaca.markets) account for US stock data.

```bash
git clone <this repository> && cd ai-trading
cp .env.example .env          # then paste your Alpaca key and secret into .env

cd services && npm install && cd ..
cd research && uv sync --all-groups && cd ..
```

To read this book as a website with search and dark mode:

```bash
uv run --project research mkdocs serve -a 127.0.0.1:8001
```

Then open <http://127.0.0.1:8001>.

The diagrams are drawn with [archify](https://github.com/tt-a1i/archify). Each one has an interactive HTML version next to its source in the chapter's `diagrams/` folder, and a static SVG in `images/`.

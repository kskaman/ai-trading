# Building a trading system, hands on

This book walks through building an AI-assisted trading system from scratch, one chapter at a time. Each chapter adds a working piece to the code in this repository and explains the system design behind it: why the pieces are split the way they are, what goes wrong in real use, and how the code guards against it.

You don't need to know anything about trading. Every market term is explained the first time it appears, and there is a glossary at the end of each chapter. You do need to be comfortable reading code; the examples are in TypeScript and Python.

## How it relates to *Intelligent Markets*

The chapters follow the order of the book *Intelligent Markets: Building AI-Driven Algorithmic Trading Systems from First Principles to Production*, and keep its chapter numbers so you can read the two side by side. Chapters 1 and 2 (market structure and statistics) are background reading and have no code here, so this book starts at Chapter 3.

The code here is written fresh rather than copied. Where it does something differently from the original, the chapter says what and why, including a few bugs in the original listings.

| Chapter | What you build | Status |
|---|---|---|
| [3. Market data](03-market-data/index.md) | Download, stream, store, check and enrich price data | Done |
| 4. Strategies | Turn features into buy and sell signals | Next |

## The two halves of the code

| Folder | Language | Job |
|---|---|---|
| `services/` | TypeScript on Node 22 | Talks to the outside world: market data APIs now, brokers and live trading later |
| `research/` | Python 3.12 | Works on stored data: cleaning, features, and later strategies, models and backtests |
| `contracts/` | JSON | The file formats both halves agree on |
| `book/` | Markdown | This book. Each chapter folder holds its text, images and diagram sources |

Chapter 3 explains why the system is split this way.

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

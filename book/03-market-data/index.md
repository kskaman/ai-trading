# Chapter 3: Market data

Every decision a trading system makes starts with prices. If the prices are wrong, late, or quietly missing, everything built on top of them is wrong too, and nothing will warn you. A strategy that looked brilliant in testing can lose money live because of one bad price it learned from.

In this chapter you build the part of the system that gets prices, checks them and stores them, and then turns them into the numbers later chapters learn from. By the end you'll have:

- a TypeScript program that downloads years of stock and crypto prices and keeps them up to date,
- a second one that receives live prices every minute over a permanent connection,
- a folder of files (the "data lake") that holds every price exactly once,
- a Python step that checks the data for problems and builds a feature table for Chapter 4.

Here is the whole flow. Each box is a piece of code you'll read in this chapter.

![Chapter 3 pipeline: data sources feed two TypeScript programs, which pass a gate and write Parquet files; Python reads them, flags problems and writes a feature table](images/pipeline.svg)

[Open the interactive version](diagrams/pipeline/pipeline.html) to click any box and read what it does.

## 3.1 What market data looks like

### Trades and bars

When someone buys a share of Apple from someone else, that's a **trade**: a price, a size and a time. Apple shares trade millions of times a day. Most systems don't work with every trade. They group trades into **bars**, one per fixed slice of time, and describe each slice with five numbers:

| Field  | Meaning                               |
| ------ | ------------------------------------- |
| open   | price of the first trade in the slice |
| high   | highest trade price in the slice      |
| low    | lowest trade price in the slice       |
| close  | price of the last trade in the slice  |
| volume | how many shares changed hands         |

People call this **OHLCV**. Here is a real daily bar from the data you'll download, Apple on 24 December 2026:

```text
open 343.575   high 345.83   low 342.6005   close 345.67   volume 12,941,256
```

The slice length is the **interval**. This project supports `1m`, `5m`, `15m`, `1h` and `1d` (one minute to one day). Daily bars are enough for strategies that hold positions for days or weeks. Minute bars are for strategies that react within a day.

Each bar also has a time, and you have to decide what that time means. Here it is always **when the bar opened, in UTC**. That rule sounds fussy until you meet Alpaca's daily bars, which are stamped `05:00 UTC`. That is midnight in New York, where the stock market lives (04:00 UTC in summer). The bar for 24 December covers the trading on 24 December, even though `05:00 UTC` might look like the 25th to someone in Asia.

### Where prices come from

Free and cheap sources are fine for learning. Paid sources add accuracy, deeper history and faster delivery. This project uses two free ones:

- **Alpaca** for US stocks. You get a key and a secret with a free account.
- **Coinbase** for crypto, through **ccxt**, a library that gives a hundred-plus crypto exchanges the same programming interface. No account is needed for prices.

### One exchange or all of them

A US stock trades on more than a dozen exchanges at once. The **SIP** (securities information processor) combines all of them into one feed, the consolidated tape. **IEX** is a single exchange. Alpaca offers both:

| Feed  | Covers            | Free plan                            |
| ----- | ----------------- | ------------------------------------ |
| `sip` | every US exchange | yes, once the data is 15 minutes old |
| `iex` | IEX only          | yes, in real time                    |

The difference is large. Here are the same five Apple days from both feeds:

```text
day          SIP close   SIP volume    IEX close   IEX volume   IEX share
2026-12-18   337.76      146,214,938   337.98      1,962,011    1.3%
2026-12-21   342.01       39,071,721   341.92      1,444,176    3.7%
2026-12-22   341.54       32,578,279   341.62        825,749    2.5%
2026-12-23   342.43       24,528,413   342.27        648,755    2.6%
2026-12-24   345.67       12,941,256   345.83        454,754    3.5%
```

IEX sees about 2 to 4% of the shares traded, and its closing price is off by a few cents. Mixing the two feeds would make volume look like it collapsed overnight. So the code makes the feed part of the data's name: bars are stored as coming from `alpaca-sip` or `alpaca-iex`, never just "alpaca". Recording where each piece of data came from is called **lineage**. It will save you from mistakes like this one again and again.

### Splits change history

On 31 August 2020 Apple did a 4-for-1 **stock split**: every share became four shares, each worth a quarter as much. Nothing about the company changed, but the price did. Here is what Alpaca returns for those days with and without adjustment:

```text
               26 Aug   27 Aug   28 Aug   31 Aug   1 Sep
raw            506.09   500.04   499.23   129.04   134.18
split-adjusted 126.52   125.01   124.81   129.04   134.18
```

In the raw prices, Apple "falls" 74% in one day. Any strategy reading them would think the company crashed. Split-adjusted prices divide everything before the split by four, so the day shows its true move, up 3.4%. This project always asks for split-adjusted prices (`adjustment: 'split'` in [alpaca-rest.ts](../../services/src/market-data/alpaca-rest.ts)).

Two consequences are worth knowing now:

- An adjusted history can change after you download it. If a company splits next month, every older price gets divided again. Prices you stored before the split are then on the old scale. Section 3.8 shows how the quality check catches that.
- Dividends are not adjusted here. When a company pays a dividend, its price drops by about the dividend amount, and a pure price return understates what a shareholder earned. That matters for long-term returns. We note it and move on.

## 3.2 The shape of the system

### Why two languages

The system is split by what each part does:

- **`services/`** (TypeScript, Node 22) talks to the outside world. It makes HTTP requests, holds WebSocket connections open, retries when the network fails, and later it will send orders to a broker. Node is good at waiting on many network connections at once without freezing.
- **`research/`** (Python) works on data that is already stored. Cleaning, statistics, features, and later machine learning and backtests. Python has pandas, NumPy and the scientific libraries that TypeScript lacks.

Neither half calls the other. They share files.

### Files as the meeting point

`services/` writes price files into `data/lake/raw/`. `research/` reads them. That folder is the **raw zone** of the data lake. A data lake is just a folder of data files with agreed names and formats; there's no server.

Why files rather than a database both sides connect to? The database used here, DuckDB, runs inside the program that uses it, and only one program can write to a database file at a time. If the stream were writing while Python tried to read, one of them would fail. Plain files avoid the problem. A finished file can be read by any number of programs at once, and a writer replaces a file in one step, so readers see either the old file or the new one.

### The contract

When two programs share files, they have to agree on what's in them. That agreement is written down in [contracts/raw-bars.json](../../contracts/raw-bars.json): the folder layout and the columns, in order, with their types and meanings.

```json
{ "name": "ts",     "type": "TIMESTAMP", "meaning": "When the bar opened, in UTC" },
{ "name": "volume", "type": "DOUBLE",    "meaning": "Amount traded; a DOUBLE because crypto trades fractions of a coin" },
```

The contract is also code. The TypeScript writer builds its table from this file, and both test suites check against it. If someone renames a column on one side only, a test fails before any data is corrupted.

### The folders

```text
ai-trading/
├── .env.example            settings template; copy to .env (never committed)
├── contracts/
│   └── raw-bars.json       the file format both halves agree on
├── services/               TypeScript
│   ├── src/shared/         config.ts, retry.ts, circuit-breaker.ts
│   ├── src/market-data/    bar.ts, alpaca-rest.ts, ccxt-candles.ts, alpaca-stream.ts, lake-writer.ts
│   ├── src/cli/            fetch-bars.ts, stream-bars.ts (the commands you run)
│   └── test/               one test file per module
├── research/               Python
│   ├── src/research/market_data/   lake_reader.py, quality.py, features.py
│   ├── src/research/cli/           build_features.py
│   └── tests/
├── book/                   this book
└── data/lake/              created when you fetch data; not committed
    ├── raw/                written by services/
    └── features/           written by research/
```

Later chapters add folders next to `market-data/` and `market_data/`, such as `strategies/` and `execution/`.

## 3.3 Settings in one place

A trading system has many knobs: API keys, which data feed to use, where files go. If they're scattered through the code as `process.env.SOMETHING`, a typo shows up hours later as a strange failure halfway through a download. So every setting is read in one file, checked once at startup, and then passed around as a typed object.

[config.ts](../../services/src/shared/config.ts) describes the settings with **zod**, a library that checks data against a schema:

```ts
const EnvSchema = z.object({
  ALPACA_API_KEY: z.string().optional(),
  ALPACA_API_SECRET: z.string().optional(),
  ALPACA_FEED: z.enum(["iex", "sip"]).default("sip"),
  CRYPTO_EXCHANGE: z.string().min(1).default("coinbase"),
  LAKE_DIR: z.string().min(1).default("data/lake"),
});
```

The values come from a `.env` file at the repository root, which holds your keys and is listed in `.gitignore` so it's never committed. [.env.example](../../.env.example) is the template you copy. Python reads the same `.env` file in [config.py](../../research/src/research/config.py), so both halves agree on where the lake is.

A wrong value stops the program before it does anything:

```text
$ ALPACA_FEED=sipp npm run fetch-bars -- --symbols AAPL
Invalid settings:
✖ Invalid option: expected one of "iex"|"sip"
  → at ALPACA_FEED
```

This is called **failing fast**. It's much cheaper to fail at second zero with a clear message than at minute forty with a confusing one.

## 3.4 Asking for history: REST and pages

### One request

Past prices come from a **REST API**: you send an HTTP request, you get a response. Alpaca's request for Apple's daily bars looks like this:

```text
GET https://data.alpaca.markets/v2/stocks/AAPL/bars
      ?timeframe=1Day&start=2020-01-01T00:00:00Z&end=...&limit=10000
      &adjustment=split&feed=sip
headers: APCA-API-KEY-ID: <key>   APCA-API-SECRET-KEY: <secret>
```

The keys travel in headers, never in the URL. URLs end up in logs and browser histories.

### Many requests: pagination

One response holds at most 10,000 bars. Six years of minute bars is over a million. So the API hands back a page of bars plus a `next_page_token`, and you send the same request again with that token until no token comes back. This is **pagination**, and nearly every data API works this way. From [alpaca-rest.ts](../../services/src/market-data/alpaca-rest.ts):

```ts
do {
  // ...build the URL, adding page_token if we have one...
  const page = AlpacaPage.parse(
    await this.breaker.call(() =>
      withRetry(() => this.get(url), this.options.retry),
    ),
  );
  for (const b of page.bars ?? []) {
    bars.push({
      source: this.source,
      symbol,
      interval,
      ts: new Date(b.t),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
    });
  }
  pageToken = page.next_page_token ?? undefined;
} while (pageToken);
```

`AlpacaPage.parse` checks the response against a zod schema. If Alpaca ever changes its response format, this line fails with a clear error instead of putting `undefined` prices into your data. Section 3.5 covers `breaker.call` and `withRetry`.

### The 15-minute rule, and clocks that disagree

A free account may read SIP data only once it's 15 minutes old. So the client asks for data up to "now minus 15 minutes". During testing, that worked for Apple and then failed for Microsoft two seconds later:

```text
AAPL 1d: 1755 bars, 2020-01-02 to 2026-12-24 -> data\lake\raw\alpaca-sip\1d\AAPL
MSFT 1d: FAILED, Alpaca 403: {"message":"subscription does not permit querying recent SIP data"}
```

Logging the request showed it ended at `05:45:40`, when Alpaca's clock read about `06:00:40`: exactly 15 minutes, right on the line. Alpaca checks the rule against its own clock, and two computers' clocks are never quite equal, so a request at the boundary passes or fails by chance. The fix is a margin: the client now stops 20 minutes back. Whenever a limit depends on time, leave room for clock drift.

Notice also that the error was not retried. A 403 means "you're not allowed", and asking again won't change that. Section 3.5 is about telling those errors apart.

### Unfinished bars

If you fetch today's daily bar at 11 a.m., you get a bar whose close is the 11 a.m. price. At 4 p.m. that bar's close will be different. Store the 11 a.m. version and your history holds a price that never was a daily close. [bar.ts](../../services/src/market-data/bar.ts) has a check for this:

```ts
export function isClosed(bar: Bar, now: Date): boolean {
  return bar.ts.getTime() + INTERVAL_MS[bar.interval] <= now.getTime();
}
```

A bar is stored only once its whole time window has passed. The fetch output tells you when it skipped one:

```text
BTC/USD 1h: 1301 bars, 2026-11-01 to 2026-12-25 (1 unfinished skipped) -> data\lake\raw\coinbase\1h\BTC-USD
```

### Crypto through ccxt

[ccxt-candles.ts](../../services/src/market-data/ccxt-candles.ts) does the same job for crypto. ccxt calls bars "candles", and each exchange returns a few hundred per request, so the code pages forward by time: ask for candles since T, then ask again from just after the last candle received, until it reaches the end date.

Exchanges differ in how much history they keep. Kraken was the first default here, and every request for hourly candles returned exactly 720 of them, the most recent 30 days, no matter how far back the start date was. The code didn't complain, so you'd have three weeks less data than you asked for and no idea why. Two changes came out of that. The default became Coinbase, which pages back through history properly. And the fetch command now says when the data starts later than you asked:

```text
NOPE 1d: 227 bars, 2022-09-29 to 2023-08-24 (nothing before 2022-09-29) -> data\lake\raw\alpaca-sip\1d\NOPE
ZZZZQ 1d: no bars at all since 2020-01-01; check the symbol
```

### One interface, two sources

The fetch command doesn't care whether it's talking to Alpaca or Coinbase. Both classes implement the same small interface:

```ts
export interface BarSource {
  readonly source: string;
  fetchBars(
    symbol: string,
    interval: Interval,
    start: Date,
    end: Date,
  ): Promise<Bar[]>;
}
```

Each class also receives what it depends on, such as the `fetch` function or the ccxt exchange object, through its constructor, with a sensible default. That's **dependency injection**, and its main payoff is testing. The tests in [alpaca-rest.test.ts](../../services/test/market-data/alpaca-rest.test.ts) pass in a fake `fetch` that returns two pages, and check that the client follows the page token, sends keys as headers and gives up at once on a 403. No network is involved, so the tests run in milliseconds and never flake.

> **Try it.** Download six years of daily bars for three stocks, then crypto:
>
> ```bash
> cd services
> npm run fetch-bars -- --symbols AAPL,MSFT,SPY --start 2020-01-01
> npm run fetch-bars -- --source crypto --symbols BTC/USD,ETH/USD --interval 1h --start 2026-11-01
> ```
>
> Run the first command again without `--start`. It continues from the last stored bar, finds nothing new and says so.

## 3.5 When the network fails

Networks fail all the time: Wi-Fi drops, a server restarts, you send too many requests and get told to slow down. A data program that crashes on the first error is useless, and one that retries forever is worse. The skill is telling errors apart.

### Passing errors and permanent ones

| What happened                | Example                     | Will retrying help?           |
| ---------------------------- | --------------------------- | ----------------------------- |
| Timeout, dropped connection  | `fetch failed`              | Probably, in a moment         |
| HTTP 429 "too many requests" | rate limit hit              | Yes, after waiting            |
| HTTP 5xx                     | server error, outage        | Maybe; the server may recover |
| HTTP 401/403                 | bad key, not allowed        | No, never                     |
| HTTP 404/422                 | unknown symbol, bad request | No, never                     |

[retry.ts](../../services/src/shared/retry.ts) encodes the table:

```ts
export function isTransient(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500;
  return true; // no status code: a timeout or a dropped connection
}
```

### Retry with backoff

`withRetry` runs a function and, on a passing error, waits and tries again: 500 ms, then 1 s, then 2 s. Doubling the wait each time is **exponential backoff**. If a server is overloaded, clients that retry quickly make it worse, and backing off gives it room to recover. The code also adds up to 25% random **jitter** to each wait. Without it, a thousand clients that failed at the same moment would all retry at the same moment too.

### The circuit breaker

Retries handle a blip within one call. They don't help when the service is down for ten minutes. Then every call would wait through all its retries, fail, and the next call would do the same, hammering a broken server and making your program crawl.

A **circuit breaker** is the answer, named after the switch in your house that cuts power when something's wrong. It sits in front of a service and has three states:

![Circuit breaker states: Closed opens after 5 failures in a row; Open waits for a cooldown; Half-open lets one test call through, which closes the circuit if it works and re-opens it if it fails](images/circuit-breaker.svg)

[Interactive version](diagrams/circuit-breaker/circuit-breaker.html)

- **Closed**, the normal state. Calls go through. The breaker counts failures in a row.
- **Open**, after 5 failures in a row. Calls fail immediately with `CircuitOpenError`, without touching the network, for 30 seconds.
- **Half-open**, after the cooldown. Exactly one test call goes through. If it works, the circuit closes. If it fails, it opens again for another 30 seconds.

Two details in [circuit-breaker.ts](../../services/src/shared/circuit-breaker.ts) matter:

- A 403 or a 404 doesn't count as a failure. The service answered, so it's up; the problem is our request. Counting those would let one typo in a symbol shut off data for every symbol.
- In half-open, other calls are refused while the test call runs. Otherwise a crowd of waiting calls would all rush a service that may still be fragile.

The two tools stack: `breaker.call(() => withRetry(request))`. One call that still fails after all its retries counts once for the breaker.

The tests in [circuit-breaker.test.ts](../../services/test/shared/circuit-breaker.test.ts) use a fake clock that the test moves forward by hand, so "wait 30 seconds" takes no time at all. Passing the clock in (`now: () => clock`) is the same dependency injection idea as passing in `fetch`.

## 3.6 Live data over a WebSocket

### Pull and push

REST is pull: you ask, you get an answer. For live prices you'd have to ask every few seconds, mostly to hear "nothing new". A **WebSocket** is a connection that stays open, and the server pushes a message whenever there's news. Alpaca pushes a bar for each symbol you subscribe to, shortly after each minute ends.

A session has a short handshake before data flows:

![One stream session: connect, connected, auth, authenticated, subscribe, subscription, then a bar every minute and a write to the lake once a minute; when the connection closes the client waits and reconnects, except after a fatal error like 402](images/stream-session.svg)

[Interactive version](diagrams/stream-session/stream-session.html)

Every message is JSON. The server's first message is `[{"T":"success","msg":"connected"}]`, the client answers with its key and secret, and so on. [alpaca-stream.ts](../../services/src/market-data/alpaca-stream.ts) reacts to each message type in turn.

### Connections drop

A connection that stays open for hours will close at some point. The client's job is to notice and reconnect, with the same backoff idea as before: wait 1 second, then 2, then 4, up to 60. A session that got as far as subscribing counts as healthy, so after it drops the wait starts again at 1 second. After 8 failed sessions in a row the client gives up and reports an error.

Some errors can't be fixed by reconnecting, and retrying them would only get you banned for hammering the server:

| Code | Meaning                                     | What the client does    |
| ---- | ------------------------------------------- | ----------------------- |
| 402  | bad key or secret                           | stop with an error      |
| 405  | too many symbols for your plan              | stop with an error      |
| 409  | your plan doesn't include this feed         | stop with an error      |
| 406  | connection limit (the free plan allows one) | reconnect after a pause |
| 500  | server error                                | reconnect after a pause |

### One bad message must not kill the stream

The stream runs code you don't control on every message: your `onBar` handler. If that code throws an exception, the exception would escape into the WebSocket's event handler and crash the whole program. So the client catches it, logs it and keeps going. The same goes for a message that isn't valid JSON. The test `survives a broken onBar handler and junk messages` checks exactly that.

### Saving the stream

`stream-bars --save` collects bars in memory and writes them to the lake once a minute. Two writes must never overlap, because they share one DuckDB connection, so each write waits for the previous one to finish. When you press Ctrl+C, the program stops the stream, writes what's left and exits.

> **Try it.** Alpaca runs a practice stream with a fake symbol, `FAKEPACA`, that sends bars around the clock, so you can try this on a weekend:
>
> ```bash
> cd services
> npm run stream-bars -- --feed test --save
> ```
>
> ```text
> Subscribed to minute bars for FAKEPACA
> 2026-12-25T06:04:00.000Z FAKEPACA O 132.65 H 136 L 132.12 C 134.65 V 205
> Saved 1 bars to the lake
> ```
>
> During market hours, use real symbols: `npm run stream-bars -- --symbols AAPL,MSFT`. The free plan streams from IEX only.

## 3.7 Storing bars: Parquet and DuckDB

### Parquet

A CSV file stores data row by row as text. **Parquet** stores it column by column, in binary, compressed. That has three effects:

- A query that needs only `close` reads only the `close` column. With dozens of columns, that's far less disk reading.
- Values in a column are similar to each other (prices near 340, then 341), so they compress well. Six years of daily bars for one stock is a few tens of kilobytes.
- Types are stored with the data. A timestamp stays a timestamp; nobody has to guess whether `01/02/2024` means January or February.

**DuckDB** is a SQL database that runs inside your program, the way SQLite does, and reads Parquet files directly. Both halves of the project use it: TypeScript to write files, Python to read them.

### Where the files go

```text
data/lake/raw/{source}/{interval}/{symbol}/{year}.parquet
data/lake/raw/alpaca-sip/1d/AAPL/2024.parquet
data/lake/raw/coinbase/1h/BTC-USD/2026.parquet
```

Splitting data into folders by the things you filter on is called **partitioning**. Reading one symbol means opening one folder, and updating 2026 rewrites only the 2026 file. `BTC/USD` can't be a folder name because of the slash, so the folder is `BTC-USD`. The real symbol is still stored inside the file.

### Writing twice is safe

Say a download fails halfway, or you run it twice, or the stream and a backfill both deliver the 10:31 bar. You want one copy of each bar. An operation you can repeat without changing the result is **idempotent**, and it makes failures easy: when in doubt, run it again.

[lake-writer.ts](../../services/src/market-data/lake-writer.ts) gets this by rebuilding the year file from the old rows plus the new ones, keeping one row per timestamp, the most recently written:

```sql
COPY (
  SELECT * FROM (SELECT * FROM incoming UNION ALL BY NAME SELECT * FROM read_parquet('…/2024.parquet'))
  QUALIFY row_number() OVER (PARTITION BY ts ORDER BY ingested_at DESC) = 1
  ORDER BY ts
) TO '…/2024.parquet.tmp' (FORMAT parquet, COMPRESSION zstd)
```

Then it renames `2024.parquet.tmp` to `2024.parquet`. On the same disk, a rename happens in one step. A reader opening the file sees the old version or the new one, never half of each. Writing to a temporary file and renaming is the standard way to make a file update **atomic**.

Rebuilding a whole year to add one bar sounds wasteful, and at a million rows a year it would be. For daily and hourly bars it takes milliseconds. A bigger system would append small files and merge them later; that's a reasonable exercise once you need it.

### Look inside the lake yourself

The files are ordinary Parquet, so any tool can read them. From the `research` folder:

```bash
uv run python -c "import duckdb; print(duckdb.sql(\"SELECT symbol, count(*) bars, min(ts), max(ts) FROM read_parquet('../data/lake/raw/alpaca-sip/1d/*/*.parquet') GROUP BY symbol\"))"
```

## 3.8 Cleaning: refuse, flag or find

Real market data has errors. The question for each kind is what to do about it.

| Kind       | Example                             | What we do                           | Where                       |
| ---------- | ----------------------------------- | ------------------------------------ | --------------------------- |
| Impossible | high below low, negative price, NaN | refuse it; it never reaches the lake | `services/`, before writing |
| Unfinished | today's daily bar at 11 a.m.        | skip it until it closes              | `services/`, before writing |
| Suspicious | a 30% jump in one bar               | keep it, add a flag                  | `research/`                 |
| Missing    | no bar on a trading day             | list it                              | `research/`                 |

The line between refusing and flagging is deliberate. An impossible bar can't be true, so storing it helps nobody. A suspicious bar might be true. Markets do crash, and deleting real crashes would make a strategy look safer than it is. So suspicious bars are kept, marked, and left for a person or a later step to decide.

### Impossible bars

[bar.ts](../../services/src/market-data/bar.ts) checks every bar before it's stored:

```ts
if (![...prices, bar.volume].every(Number.isFinite))
  return "a value is not a finite number";
if (prices.some((p) => p <= 0)) return "a price is zero or negative";
if (bar.volume < 0) return "volume is negative";
if (bar.high < Math.max(bar.open, bar.close, bar.low))
  return "high is below another price";
if (bar.low > Math.min(bar.open, bar.close, bar.high))
  return "low is above another price";
```

The first line catches an easy-to-miss case. `Infinity` is larger than every number, so a bar with every price at `Infinity` passes all the "is high at least…" checks. Only an explicit finite check refuses it.

### Outliers: a yardstick that bad data can't bend

An **outlier** is a bar whose price move is far bigger than the symbol's usual moves. The usual way to measure "far bigger" is a **z-score**: how many standard deviations the move is from the average move. A z-score of 8 means eight times the usual spread.

[quality.py](../../research/src/research/market_data/quality.py) makes two choices that the obvious version gets wrong.

First, the yardstick for bar _t_ is built from the 50 bars _before_ it. If bar _t_ were included, a huge move would inflate the very spread it's compared with and partly hide itself.

Second, it uses the **median** and the **median absolute deviation** (MAD) instead of the mean and standard deviation. Here is why, using a test series that moves about 1% an hour, with a bad price that spikes 50% at bar 100 and another that spikes 30% at bar 110:

```text
                      bar 100 (spike)   bar 101 (back down)   bar 110 (second spike)
mean / std z-score         40.3               -6.9                    3.1
```

The first spike is obvious. But it then sits inside the yardstick for the next 50 bars and makes the standard deviation huge, so the second bad price scores 3.1 and slips through. One error hides the next. A median barely moves when one value is extreme, so with median and MAD all three bars are flagged. The test `test_one_bad_print_does_not_hide_the_next` keeps it that way.

```python
previous = log_return.shift(1).rolling(window, min_periods=20)
center = previous.median()
mad = previous.apply(lambda x: np.nanmedian(np.abs(x - np.nanmedian(x))), raw=True)
z = (log_return - center) / (1.4826 * mad).replace(0, np.nan)
out['is_outlier'] = z.abs() > z_limit
```

The 1.4826 makes MAD comparable to a standard deviation for normally distributed data, so `z_limit = 8` means roughly what you'd expect.

### Flags are questions

Run the check on six years of SPY, a fund that tracks the 500 largest US companies:

```text
SPY 1d: 1755 bars 2020-01-02 to 2026-12-24 | 0 missing, 3 outliers, 0 stale
  outlier: 2020-03-09, close 276.32 (-7.1%)
  outlier: 2020-03-16, close 241.06 (-10.8%)
  outlier: 2025-04-09, close 548.62 (+10.5%)
  Each outlier is real news, a split, or a bad price: look it up.
```

All three are real. The first two are the COVID crash of March 2020. The third is 9 April 2025, when the US paused most of the tariffs it had announced a week earlier and the market jumped. A cleaning step that deleted outliers would have erased the most important days in the data.

The detector has limits too, and fifteen-minute Apple bars show one:

```text
AAPL 15m: 1529 bars 2026-12-01 to 2026-12-24 | 0 missing, 18 outliers, 0 stale
  outlier: 2026-12-02 09:30 New York, close 350.38 (-0.5%)
  outlier: 2026-12-03 04:00 New York, close 349.19 (-0.5%)
  outlier: 2026-12-03 09:30 New York, close 345.72 (-1.1%)
```

These moves are tiny. They're flagged because of _when_ they happen: 09:30 is the market open and 04:00 is the start of pre-market trading. Both follow hours of thin, quiet trading, and the detector compares each bar with the bars just before it. A move that's ordinary at the open looks extreme next to the quiet night before. The fix would be to compare each bar with the same time of day on earlier days. It's left as an exercise because daily data, which Chapter 4 uses, doesn't have this problem.

### Stale bars

A bar with zero volume means nothing traded. Its price is just the last price repeated, and it tells you nothing about what a buyer would have paid. These get `is_stale`. Alpaca rarely sends such bars for stocks (it skips minutes with no trades), but crypto exchanges do send them for quiet coins.

### Missing bars need a calendar

To say a bar is missing, you need to know it should exist. A Saturday with no stock bar is normal. A Tuesday with none isn't, unless it's Christmas.

`missing_bars()` handles three cases:

- **Crypto** trades every minute of every day, so every step on the clock should have a bar.
- **Daily stock bars** should exist for every New York Stock Exchange trading day. The `exchange_calendars` library knows those, including holidays and half days.
- **Intraday stock bars** should exist for every step of regular trading hours, 09:30 to 16:00 New York. Bars outside those hours are extra; thin trading leaves gaps there that mean nothing.

On real data, six years of daily stock bars come back with 0 missing out of 1,755 trading days. The Coinbase data has a real hole:

```text
BTC/USD 1h: 1301 bars 2026-11-01 to 2026-12-25 | 1 missing, 7 outliers, 0 stale
  missing: 2026-12-19 17:00 UTC
```

Both Bitcoin and Ether are missing the same hour, which points to the exchange (an outage or maintenance) rather than to our code.

### Never fill gaps quietly

The tempting fix for a missing bar is to copy the previous bar into the hole, which is called **forward-filling**. It hides the problem: a strategy would see a calm, flat hour that never happened. This project lists gaps and leaves them empty. If a later step needs a regular grid, it can fill on purpose, and it will know which values it invented.

### Survivorship bias: the data you can't see

`NOPE` returned 227 bars, from September 2022 to August 2023, and then nothing: the symbol stopped trading. Companies get delisted, go bankrupt or merge, and when they do, they drop out of "the list of stocks" most people download.

If you test a strategy on today's 500 largest companies over the last ten years, you've quietly picked the winners in advance. The companies that collapsed and left the index aren't in your list. Results look better than any real investor could have done. This is **survivorship bias**. The fix is **point-in-time** data: on each past date, use the list of companies that existed on that date. Free sources don't provide it, so treat any backtest in this book as optimistic, and remember why.

## 3.9 Features: what a model can learn from

### What a feature is

A model can't do much with "the close was 345.67". That number says nothing on its own. It learns from numbers that compare things: how much the price moved this week, whether it's above its recent average, whether today's volume is unusual. Those numbers are **features**. [features.py](../../research/src/research/market_data/features.py) builds these:

| Feature                             | Meaning                                               | Example reading                       |
| ----------------------------------- | ----------------------------------------------------- | ------------------------------------- |
| `return_1`, `return_5`, `return_20` | price change over the last 1, 5, 20 bars              | `0.0095` = up 0.95%                   |
| `volatility_20`                     | how jumpy returns were over 20 bars, scaled to a year | `0.21` = about 21% a year             |
| `price_vs_sma_50`                   | distance from the 50-bar average price                | `-0.01` = 1% below                    |
| `rsi_14`                            | share of recent movement that was upward, 0 to 100    | above 70 is often called "overbought" |
| `volume_ratio_20`                   | volume compared with the 20-bar average               | `0.30` = a very quiet day             |
| `range_pct`                         | (high − low) / close                                  | how wide the bar was                  |
| `close_position`                    | where the close sits in the bar, 0 = low, 1 = high    | `0.9` = closed near the high          |

Here are the last three rows for Apple. The last row is 24 December, a half trading day, and its volume ratio of 0.30 shows it:

```text
                            close  return_1  volatility_20   rsi_14  price_vs_sma_50  volume_ratio_20  target_return_next_1
2026-12-22 05:00:00+00:00  341.54   -0.0014         0.2147  48.9549          -0.0118           0.7051                0.0026
2026-12-23 05:00:00+00:00  342.43    0.0026         0.2076  49.8439          -0.0093           0.5408                0.0095
2026-12-24 05:00:00+00:00  345.67    0.0095         0.2104  53.0499          -0.0001           0.2990                   NaN
```

### Look-ahead bias, the most expensive bug in trading

Suppose a feature for Monday accidentally uses Tuesday's price. In a backtest, the strategy "knows" tomorrow, trades on it, and looks wonderful. Live, tomorrow isn't available, and the strategy loses money. This is **look-ahead bias**. It's easy to cause: one rolling window that's centered instead of trailing, or one `shift(-1)` in the wrong place, and nothing crashes.

The rule in this project is: **row _t_ may use bars up to and including bar _t_, and nothing after.** Row _t_ is what you know when bar _t_ closes, which is when you'd decide what to do.

A rule is only as good as its test. [test_features.py](../../research/tests/test_features.py) checks this one directly. It builds features, then multiplies every price after day 200 by three and builds them again. If any feature on day 200 or earlier changes, something looked ahead:

```python
def test_features_never_look_ahead():
    cut = 200
    future_changed = BARS.copy()
    future_changed.iloc[cut + 1 :] *= 3.0

    before = build_features(BARS, 365).iloc[: cut + 1]
    after = build_features(future_changed, 365).iloc[: cut + 1]

    pd.testing.assert_frame_equal(before, after)
```

Every feature you add later is covered by this test automatically.

### Targets use the future on purpose

To train a model you also need the answer it should predict: what happened next. `build_targets()` computes the return over the next 1 and 5 bars, which by definition uses the future. So it lives in a separate function, and its columns all start with `target_`. Never feed a `target_` column to a model as an input. The last row's target is empty, because nobody knows the bar after the last one.

### How many bars make a year

`volatility_20` is scaled to a year so you can compare a daily figure with an hourly one. Scaling needs the number of bars in a year: 252 trading days for stocks and 365 for crypto, which never closes. Intraday stocks are harder. Regular trading is 6.5 hours, but the SIP data has bars almost around the clock, Sunday evening to Friday, because it includes pre-market, after-hours and overnight trading. Fifteen-minute Apple bars average about 90 a day, not 26. So for intraday stocks, `periods_per_year()` counts the bars per day in the data itself instead of assuming.

### The feature table

`build_features` writes one file per symbol to `data/lake/features/{source}/{interval}/{symbol}.parquet`, holding the bars, their quality flags, the features and the targets, one row per bar. That file is what Chapter 4 reads.

## 3.10 Run the whole chapter

From the repository root, with your keys in `.env`:

```bash
# 1. Download history (TypeScript)
cd services
npm run fetch-bars -- --symbols AAPL,MSFT,SPY --start 2020-01-01
npm run fetch-bars -- --source crypto --symbols BTC/USD,ETH/USD --interval 1h --start 2026-11-01

# 2. Check it and build features (Python)
cd ../research
uv run python -m research.cli.build_features --source alpaca-sip --interval 1d
uv run python -m research.cli.build_features --source coinbase --interval 1h

# 3. Run both test suites
cd ../services && npm test && npm run typecheck
cd ../research && uv run pytest
```

Run step 1 again any day to add the newest bars, then step 2 to rebuild the features.

## 3.11 Where this differs from the book

_Intelligent Markets_ covers the same ground in Chapter 3. Its listings are a good map, but several have problems worth knowing before you copy them:

- **The paper-trading switch can't turn off.** `self.paper = paper or os.environ.get('ALPACA_PAPER', 'true').lower() == 'true'`: with the default `paper=True` the environment variable is never read, and with `paper=False` the variable's default `'true'` wins. Here, settings are parsed once, and Chapter 3 doesn't trade at all.
- **The retry loop retries everything and trips its own breaker.** It catches every exception, including a bad key, and counts every attempt as a breaker failure, so one call with three retries is most of the way to opening the circuit. In half-open, it lets every waiting call through. Here, only passing errors are retried, a call counts once, and half-open allows one test call.
- **The outlier check measures a bar against itself.** Its rolling mean and standard deviation include the current bar, and it uses the mean and standard deviation, so one spike hides the next (section 3.8).
- **The staleness check never fires.** It flags volume below `median × min_volume_threshold`, and the default threshold is `0.0`.
- **The gap filler invents weekends.** `forward_fill_gaps` resamples daily stock data to every calendar day and forward-fills up to five bars, which creates Saturday and Sunday bars with copied prices. Its own text says not to fill gaps silently.
- **Targets sit next to features.** The book's feature engineer puts forward returns in the same table as the features with similar names, one accidental column selection away from look-ahead bias.
- **The design is bigger than it needs to be.** The book adds a dependency injection container and a "curated" table that nothing writes to. This project passes dependencies through constructors and adds layers only when a chapter needs them.

## Exercises

1. Fetch daily bars for ten stocks you know. Run the quality check and look up every outlier it reports. How many were real news?
2. Fetch Apple's daily bars from the `iex` feed (`ALPACA_FEED=iex`) and compare `volume_ratio_20` with the SIP version. Why would a strategy trained on one break on the other?
3. Alpaca can also send corrected bars after late trades arrive (`updatedBars`). Subscribe to them in `alpaca-stream.ts` and make sure the lake keeps the corrected version. Which existing behavior makes that easy?
4. A connection can go silent without closing. Add a watchdog to the stream that reconnects if no message arrives for a while, and think about why that's tricky outside market hours.
5. Make the outlier check compare each intraday bar with the same time of day on earlier days, then rerun it on 15-minute Apple bars.
6. Add a feature, such as 10-bar momentum. Then add one that deliberately looks ahead, for example with `.shift(-1)`, and watch `test_features_never_look_ahead` fail.

## Glossary

| Term                 | Meaning                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| Bar / candle         | One time slice of trading, described by open, high, low, close and volume                       |
| OHLCV                | Open, high, low, close, volume                                                                  |
| Interval             | The length of a bar's slice: 1 minute, 1 day, and so on                                         |
| SIP                  | The combined feed of every US stock exchange                                                    |
| IEX                  | A single US stock exchange, and Alpaca's free real-time feed                                    |
| Split                | One share becoming several; adjusted prices divide earlier prices to match                      |
| REST API             | Ask-and-answer HTTP interface                                                                   |
| Pagination           | Fetching a large result one page at a time with a token                                         |
| WebSocket            | A connection that stays open so the server can push messages                                    |
| Exponential backoff  | Waiting twice as long after each failure before retrying                                        |
| Jitter               | Random extra wait so clients don't retry in lockstep                                            |
| Circuit breaker      | A guard that stops calling a failing service for a while                                        |
| Dependency injection | Handing a component what it needs (a clock, a fetch function) instead of letting it create them |
| Data lake            | A folder of data files with agreed names and formats                                            |
| Raw zone             | The part of the lake that holds data as received, after basic checks                            |
| Partitioning         | Splitting data into folders by the fields you filter on                                         |
| Parquet              | A compressed, column-by-column file format for tables                                           |
| DuckDB               | A SQL database that runs inside your program and reads Parquet                                  |
| Idempotent           | Safe to repeat: doing it twice gives the same result as once                                    |
| Atomic write         | A file update that readers see entirely or not at all                                           |
| Lineage              | A record of where each piece of data came from                                                  |
| Outlier              | A move far larger than the symbol's recent moves                                                |
| MAD                  | Median absolute deviation, a spread measure that one extreme value barely moves                 |
| Forward-fill         | Copying the last known value into a gap                                                         |
| Survivorship bias    | Testing only on things that survived, which flatters the results                                |
| Point-in-time data   | Data as it was known on each past date                                                          |
| Feature              | A number derived from data that a model can learn from                                          |
| Target               | The future value a model is trained to predict                                                  |
| Look-ahead bias      | Accidentally using future information in a feature or decision                                  |
| Volatility           | How much returns jump around, usually scaled to a year                                          |

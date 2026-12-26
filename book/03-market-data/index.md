# Chapter 3 · Market data

You're reviewing yesterday's hourly chart. The bar labelled 02:00 closed at 100. The next two closes were 110 and 99. You ask your program how much the price rose over the next bar. It reports **a loss of 1%**.

The arithmetic is correct. One hour is missing from the file. The program looked at the next **row**, and that row was two hours away. Worse, the time label on the first bar marks the start of the hour. You couldn't have known its close at 02:00 either.

By the end of this chapter you'll be able to trace both mistakes, explain why a test can miss them and decide which rows you can use. You'll also have a way to collect historical and live bars, check the files and build the table that a strategy will read in Chapter 4. Nothing here places an order.

## Start with a small experiment

Run this from the repository root after the [one-time setup](../index.md#setting-up-once). For the offline path you only need Python, uv and the dependencies in `research/`. You can skip the Alpaca account and Node for now.

```powershell
uv run --project research python book/03-market-data/lab.py
```

[Open the lab code](lab.py) alongside the notes. It creates 60 invented hourly bars in memory and calls the same quality and feature functions as the project. It leaves your files alone. Each experiment starts with the original 60 bars. The first run may need internet access to install dependencies. All shell examples start at the repository root in PowerShell. On macOS or Linux use `npm` wherever you see `npm.cmd`.

| Try this | Question to answer before reading the result |
| --- | --- |
| `inspect_window` | How many of the 60 rows have all nine inputs and a five-bar answer? |
| `lose_one_hour` | Which row gets the wrong one-hour answer when 03:00 disappears? |
| `investigate_flags` | Why do two rows light up when you change one price? |
| `change_the_future` | Which numbers on the 02:00 row should change if you edit the next close? |

**Choose a route through the chapter.** For the offline lab, start with [how to read a bar](#31-what-market-data-looks-like), then jump to [cleaning](#38-cleaning-the-data) and [features and targets](#39-turning-bars-into-features-and-targets). To build the pipeline, follow [one row through the system](#32-the-shape-of-the-system), then [run the commands](#310-run-the-whole-chapter). For a second pass, try [alternative data](#311-going-further-with-the-books-feature-ideas) and use the [PDF page guide](#312-reading-the-pdf-alongside-this-project) to read the two versions side by side.

The diagram shows the whole journey. Follow either the historical download or the live stream until both reach the same files.

![Market data flows through TypeScript checks into Parquet files, then Python adds quality flags and features](images/pipeline.svg)

[Open the interactive version](diagrams/pipeline/pipeline.html) to click any box and read what it does.

## 3.1 What market data looks like

### Trades and bars

A **trade** records an exchange of shares at a particular price and time. A **quote** tells you what someone is offering to buy or sell at that moment. A **bar**, also called a candle, summarizes trades over a time interval.

Imagine a made-up stock called DEMO. These are all its trades in one minute. Assume each trade counts toward every field.

| Time in UTC | Price | Shares |
| --- | ---: | ---: |
| 14:30:03 | 100 | 100 |
| 14:30:20 | 102 | 50 |
| 14:30:45 | 99 | 25 |
| 14:30:59 | 101 | 25 |

**Build the bar by hand.** The first trade sets the **open** at 100. Scan for the largest and smallest prices to get the **high** of 102 and **low** of 99. The last trade sets the **close** at 101. Add the sizes to get **volume** of 200 shares. Read those initials in order and you have **OHLCV**. A trade at exactly 14:31:00 belongs to the next minute. Real feeds use eligibility rules, so a trade can count toward volume without changing the close. [Alpaca explains how it builds bars](https://docs.alpaca.markets/us/docs/market-data-faq).

The project supports `1m`, `5m`, `15m`, `1h` and `1d`. A one-day bar can tell you whether a price reached 102. If it also reached 99, which happened first? Swap the two middle trades above. All five numbers remain identical. A backtest that assumes the favorable price came first has invented information.

### Could you have bought at 101?

From Chapter 1, the **bid** is the highest displayed buying price and the **ask** is the lowest displayed selling price in the quotes you see. Suppose they are 100.98 and 101.02 when you receive the bar. Their difference, the **spread**, is 0.04. Buying 100 shares at the ask and selling immediately at the unchanged bid would cost 100 × 0.04 = 4 before fees, assuming enough shares at both prices. The last trade of 101 tells you neither the current ask nor how many shares are available there.

That tells you what data to collect. Use bars to study how prices changed over days. Collect quotes to study spreads. To simulate waiting for a limit order behind other buyers, you may need individual order book events and a rule for queue position. No calculation on five summary numbers can recover that queue.

### Which time is on the row?

| Clock | Meaning for the 14:30 minute | Where it lives |
| --- | --- | --- |
| Bar start | 14:30:00 UTC, the label for the interval | `ts` |
| Bar end | 14:31:00, when that minute has elapsed | Calculated from the interval |
| Available to you | For example, the message arrives at 14:31:02 | No separate arrival field here |
| Written locally | For example, the next batch is saved at 14:31:40 | `ingested_at` in the raw file |

**The earliest decision depends on what the strategy reads.** A live message handler might act after 14:31:02. A program that polls files has to wait for the write and its next poll. A download next year records next year's write time. It cannot tell you the original delivery time. Use an explicit delay assumption in historical experiments if you lack arrival records.

UTC is a shared clock. New York local time changes with daylight saving. Alpaca labels a daily stock bar at **midnight in New York**, commonly 05:00 UTC in winter and 04:00 UTC in summer. That label identifies the trading date. The opening auction and the final closing price both come later. Convert timestamps to `America/New_York` before deciding which local session they belong to.

### Choose a source by asking what could break the study

The PDF surveys providers from research downloads to specialist tick feeds. Before comparing prices, write down the instrument, interval, coverage, delay you can tolerate and date range. Ask whether a provider includes delisted names, reports corrections and documents adjustments. A fast live feed can still be the wrong choice for studying a decade of index membership.

Here we use **Alpaca** for US stocks and, by default, **Coinbase** for crypto through **CCXT**, a library that gives many exchanges a common interface. Public crypto candles need no Alpaca credentials. A common interface makes it easy to change exchanges. Each exchange still sees a different set of trades.

### One exchange or all of them

A US stock can trade on many venues. Alpaca labels consolidated US market data **SIP** (Securities Information Processor). **IEX** is one exchange. On Alpaca's free offering you can stream live IEX data and query older SIP history with a 15-minute restriction on recent data. Check the [feed and subscription FAQ](https://docs.alpaca.markets/us/docs/market-data-faq) if your account behaves differently.

These five days come from the original notes. They are a snapshot for comparison. Symbol `AAPL` means Apple. "IEX share" here is IEX volume divided by SIP volume for that day.

```text
day          SIP close   SIP volume    IEX close   IEX volume   IEX share
2026-12-18   337.76      146,214,938   337.98      1,962,011    1.3%
2026-12-21   342.01       39,071,721   341.92      1,444,176    3.7%
2026-12-22   341.54       32,578,279   341.62        825,749    2.5%
2026-12-23   342.43       24,528,413   342.27        648,755    2.6%
2026-12-24   345.67       12,941,256   345.83        454,754    3.5%
```

On the last day, 454,754 / 12,941,256 ≈ 3.5%. If you switched from SIP on the 23rd to IEX on the 24th, a program would report a 98% volume drop. Staying on SIP gives about 47%. Even a ratio to the recent average can be misleading if its numerator and denominator cover different venues.

This is why the code uses `alpaca-sip` and `alpaca-iex` as separate sources. Recording where a value came from is called **lineage**. Keep the feed, interval and adjustment policy with the results of each experiment.

### Splits change history

[Apple's four-for-one split](https://www.apple.com/newsroom/2020/07/apple-reports-third-quarter-results/) took effect for trading on 31 August 2020. One old share became four new shares. Compare these closes from the notes.

```text
               26 Aug   27 Aug   28 Aug   31 Aug   1 Sep
raw            506.09   500.04   499.23   129.04   134.18
split-adjusted 126.52   125.01   124.81   129.04   134.18
```

Try the calculation both ways. Dividing 129.04 by 499.23 and subtracting one gives about −74%. But you now own **four** shares. Your four shares are worth 516.16, up about 3.4% from 499.23. Equivalently, compare 129.04 with the old price divided by four, about 124.81.

The historical stock client requests `adjustment=split`. Alpaca adjusts share volume as well as prices. A cash **dividend** is a payment to shareholders. For a share that goes from 100 to 99 while paying 1, the price return is −1%, while the simplified return including cash is 0%. Our targets measure price returns. [Alpaca documents the adjustment choices](https://docs.alpaca.markets/us/reference/stockbarsingle-1).

**What if you downloaded history before the split?** A routine update appends later bars. It can leave old rows on the old scale. A large jump may trigger a warning, but the checker has no list of splits. Verify the action, re-fetch the affected history with the same adjustment policy, inspect the boundary and rebuild features. For research that has to reproduce yesterday's exact inputs, keep dated snapshots too. Replacing a file loses the previous version.

## 3.2 The shape of the system

### Why two languages

The TypeScript programs in `services/` wait for network responses and turn different messages into a common `Bar`. The Python programs in `research/` read stored bars into a **DataFrame**, a table with named columns and a time index. They use pandas and NumPy to calculate statistics across many rows. The language split is a project choice. The important boundary is that you can rerun the calculations without downloading prices again.

### Follow one row through the system

Suppose you fetch AAPL daily history for December 2026. Here is the route for one row from our local snapshot. The source links open the repository on GitHub. The same paths work in your local checkout.

| Step | What happens to the row | Code to open |
| --- | --- | --- |
| Request | Pick the provider and date range | `services/src/cli/fetch-bars.ts` |
| Translate | Turn `t` into a date, `c` into `close` and `v` into `volume` | `services/src/market-data/alpaca-rest.ts` |
| Check | Skip an unfinished interval and reject impossible prices | `services/src/market-data/bar.ts` |
| Store | Merge into `raw/alpaca-sip/1d/AAPL/2026.parquet` | `services/src/market-data/lake-writer.ts` |
| Read | Sort by time and mark timestamps as UTC | `research/src/research/market_data/lake_reader.py` |
| Inspect | Keep the row and attach flags, report missing times separately | `quality.py` in the same folder |
| Calculate | Compute nine inputs and two future answers | `features.py` in the same folder |
| Serve | Save a table that later research can read | `research/src/research/cli/build_features.py` |

A **data lake** here is a directory of files with agreed names and formats. The **raw zone** holds the accepted, standardized provider bars. The original HTTP responses and rejected rows are absent. The **feature zone** holds a table you can rebuild. DuckDB runs inside each program to read or write files. There is no database server to start.

### The contract

Both languages agree on [contracts/raw-bars.json](https://github.com/kskaman/ai-trading/blob/main/contracts/raw-bars.json). In plain language, the contract answers two different questions.

1. **Which observation is this?** The key is `(source, symbol, interval, ts)`. For example, `(alpaca-sip, AAPL, 1d, 2026-12-24 05:00 UTC)`. Changing `1d` to `1m` gives a different observation even if the timestamps match.
2. **What did we observe and when did we write it?** Five numbers hold OHLCV. A sixth field, `ingested_at`, records the local write time. The contract uses `DOUBLE` for volume so a crypto trade can be a fraction of a coin. A plain `TIMESTAMP` carries no time zone, so both sides agree to interpret it as UTC.

The writer builds a table from the listed column names and types. The reader selects OHLCV and indexes the result by `ts`. It keeps the source, symbol and interval in `bars.attrs`. The two test suites check the contract. They cannot tell whether a price is on the correct split scale or whether your clock assumptions make sense. Those need separate checks.

### The folders

```text
ai-trading/
├── .env.example            settings template for the local .env file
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
└── data/lake/              created locally when you fetch data
    ├── raw/                written by services/
    └── features/           written by research/
```

Later chapters add folders next to `market-data/` and `market_data/`, such as `strategies/` and `execution/`.

## 3.3 Settings in one place

Imagine asking for SIP history and typing `sipp`. You want a clear error before the first request. Configuration is read once at startup and then passed to the parts that need it.

[config.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/shared/config.ts) uses **Zod** to describe which values it accepts and which defaults to apply.

```ts
const EnvSchema = z.object({
  ALPACA_API_KEY: z.string().optional(),
  ALPACA_API_SECRET: z.string().optional(),
  ALPACA_FEED: z.enum(["iex", "sip"]).default("sip"),
  CRYPTO_EXCHANGE: z.string().min(1).default("coinbase"),
  LAKE_DIR: z.string().min(1).default("data/lake"),
});
```

Copy [.env.example](https://github.com/kskaman/ai-trading/blob/main/.env.example) to `.env` at the repository root only if it does not already exist. Keep keys out of code, screenshots and logs. Python reads the same file in [config.py](https://github.com/kskaman/ai-trading/blob/main/research/src/research/config.py). Values already set in the shell take priority. Relative lake paths are resolved from the repository root.

| Setting | Default or rule | A mistake to watch for |
| --- | --- | --- |
| `ALPACA_API_KEY` and `ALPACA_API_SECRET` | Supply both or neither | Supplying only one fails validation even on the crypto command. Alpaca requests require both. |
| `ALPACA_FEED` | `sip` for stock history | The live command has its own `--feed` switch, defaulting to `iex`. |
| `CRYPTO_EXCHANGE` | `coinbase` | Python expects the exchange name as the source. |
| `LAKE_DIR` | `data/lake` | Using different shell overrides in two terminals can make a successful download look missing. Use a folder inside the repo for the build command's path reporting. |

**Try a safe failure.** From the repository root run the settings tests. They pass invented settings into `parseSettings`, so you can observe the rules without touching your own keys.

```powershell
npm.cmd --prefix services test -- test/shared/config.test.ts
```

A bad feed name fails immediately. This is called **failing fast**. A valid feed name with an account that lacks access can only be diagnosed when the provider responds.

## 3.4 Asking for history with REST

### One request

An **API** is a way for programs to exchange requests and responses. With REST here, you ask for a specific piece of history over HTTP and receive a JSON response. The stock request looks like this with credentials omitted.

```text
GET https://data.alpaca.markets/v2/stocks/AAPL/bars
      ?timeframe=1Day&start=2020-01-01T00:00:00Z&end=...&limit=10000
      &adjustment=split&feed=sip
headers: APCA-API-KEY-ID: <key>   APCA-API-SECRET-KEY: <secret>
```

The keys travel in headers, never in the URL. URLs end up in logs and browser histories.

### How to know when you have the last page

A single response can contain up to 10,000 bars. A **page token** is the provider's bookmark. Follow it even when a page contains fewer rows than you requested. The [single-symbol bars reference](https://docs.alpaca.markets/us/reference/stockbarsingle-1) describes the page size and inclusive date bounds.

Suppose page one contains January 2 and token `page2`. Page two contains January 3 and a null token. If you stop after page one because it looks short, January 3 disappears. That's the exact scenario in the first [REST client test](https://github.com/kskaman/ai-trading/blob/main/services/test/market-data/alpaca-rest.test.ts).

Here is the loop in [alpaca-rest.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/alpaca-rest.ts).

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

`AlpacaPage.parse` checks the shape of the JSON. A missing `c` fails here. A numeric close above the high passes the shape check and fails the later price check. The client collects **all** pages for one symbol in memory before the command writes it. If page two fails permanently, the command reports that symbol as failed and continues with the next. You can rerun the request. For a very large download, smaller explicit date ranges reduce the work lost on a failure.

### Dates, delays and clocks that disagree

Three separate limits matter. Work through them for a hypothetical run at 15:00 UTC.

1. **What did you ask for?** A date like `--end 2024-02-01` becomes midnight UTC at the start of February 1. Alpaca includes a bar stamped exactly at the end. A January daily stock query ending there includes the January sessions and excludes the February 1 daily stamp, which comes later.
2. **What can the client request?** On SIP, it picks the earlier of your end time and 14:40. The provider's 15-minute restriction plus a five-minute cushion avoids requests right on the boundary of two computers' clocks. This cap is in the client even if your account allows newer data. An access error (HTTP 403) warrants checking the feed, dates and permissions.
3. **Is the bar finished?** The command compares each interval end with the time captured at the start of the run. Request bounds and this test serve different purposes. Neither guarantees the provider won't send a correction.

### Unfinished bars

At 14:30:45 a minute bar stamped 14:30 can still change. [bar.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/bar.ts) uses this rule for historical downloads.

```ts
export function isClosed(bar: Bar, now: Date): boolean {
  return bar.ts.getTime() + INTERVAL_MS[bar.interval] <= now.getTime();
}
```

A minute stamped 14:30 passes at 14:31. For `1d` the code adds a fixed 24 hours. A winter AAPL bar stamped 05:00 UTC passes at 05:00 UTC the following day, well after regular trading ends. This is a conservative shortcut for these daily stocks. It does not calculate the exchange close, early closing times or a daylight-saving transition. It also explains why today's daily row may still be missing after the market closes.

Here is a sample skip message from an hourly download.

```text
BTC/USD 1h: 1301 bars, 2026-11-01 to 2026-12-25 (1 unfinished skipped) -> data\lake\raw\coinbase\1h\BTC-USD
```

### Crypto through ccxt

[ccxt-candles.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/ccxt-candles.ts) reads arrays shaped like `[milliseconds, open, high, low, close, volume]`. It asks for up to 500 candles at a time. The exchange can return fewer. For hourly rows at 10:00, 11:00 and 12:00, the next request starts at 13:00. The client keeps only timestamps at or after its cursor and **strictly before** the requested end. If no fresh rows arrive, the loop stops.

**Predict the edge case.** With an end of 12:00, which rows survive? The crypto client keeps 10:00 and 11:00. Alpaca's inclusive end can also include 12:00. For identical comparisons, apply a common filter such as `start <= ts < end` after reading.

The [CCXT manual](https://github.com/ccxt/ccxt/wiki/manual#ohlcv-candlestick-charts) describes gaps and exchange history limits. The original project trial got only the most recent 720 hourly candles from Kraken. Even correct pagination cannot recover rows the exchange doesn't serve. The CLI warns about a late start only when the first accepted bar is **more than seven days plus one interval** after the requested start. Check both ends yourself even when you see no warning.

### Resume or repair?

Suppose the lake contains 10:00, 11:00 and 13:00. Without `--start` the fetch command takes the latest timestamp and adds one interval. It asks from 14:00 onward. **12:00 stays missing.**

To repair this, pass an explicit earlier start and an end beyond the hole. Use the same source, symbol and interval, then run the Python check again. For example, to revisit the missing Coinbase hour in section 3.8 with the default exchange, use the commands below after completing the download setup in section 3.10.

```powershell
npm.cmd --prefix services run fetch-bars -- --source crypto --symbols BTC/USD --interval 1h --start 2026-12-19 --end 2026-12-20
uv run --project research python -m research.cli.build_features --source coinbase --interval 1h --symbols BTC/USD
```

The provider may still have the same gap. Repeating an overlapping range also picks up revisions. On a first run, supply `--start` because the lake has no timestamp to resume from. For a historical simulation, keep the old snapshot if you need to reconstruct the information available then.

### One interface, two sources

The fetch command can ask either client for a symbol, interval and date range and receive a list of bars. Both classes implement this TypeScript interface.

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

This interface tells the command what it can ask for. **Dependency injection** tells the client which tools to use to do the work. In a normal run it uses the real HTTP function and clock. In a test you can pass in a function that returns two prepared pages and a clock fixed at midnight. You can then check the next token, the 20-minute cutoff and the response to a bad key without any network traffic.

```powershell
npm.cmd --prefix services test -- test/market-data/alpaca-rest.test.ts test/market-data/ccxt-candles.test.ts
```

**Read one test as a recipe.** Find `follows next_page_token until the last page`. Identify the two fake responses, the one call to `fetchBars` and the assertion about the second URL. Removing the token from that URL would fail the test even if the fake server kept returning the right rows.

## 3.5 When the network fails

A temporary outage and a misspelled key can both stop a download. The useful question is whether sending **the same request** again has a reasonable chance of helping.

### Which errors deserve another try?

| What happened                | Example                     | Will retrying help?           |
| ---------------------------- | --------------------------- | ----------------------------- |
| Timeout, dropped connection  | `fetch failed`              | Probably, in a moment         |
| HTTP 429 "too many requests" | rate limit hit              | Yes, after waiting            |
| HTTP 5xx                     | server error, outage        | Possibly, after a pause |
| HTTP 401/403                 | bad key, not allowed        | Check credentials and permissions |
| HTTP 404/422                 | unknown symbol, bad request | Inspect the request first |

The Alpaca client uses this rule from [retry.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/shared/retry.ts).

```ts
export function isTransient(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500;
  return true; // no status code: a timeout or a dropped connection
}
```

### Retry with backoff

`withRetry` allows **four attempts** including the first. It waits about 0.5, 1 and 2 seconds between them. Doubling the delay is **exponential backoff**. The random addition of up to 25% is **jitter**. It spreads out the next requests when many clients fail together.

Suppose the first attempt gets a 503, the second times out and the third works. The program has slept for roughly 1.5 to 1.875 seconds, **plus** the time spent waiting for each response. Each stock request has a 30-second timeout. Four full timeouts can keep you waiting for more than two minutes for a single page.

The rule has limits. An exception with no HTTP status inside the retry wrapper is treated as temporary, even a JSON parsing error. Schema validation happens outside that wrapper. The crypto adapter uses its own rule, retrying errors that CCXT classifies as network problems.

### The circuit breaker

Retries handle a brief interruption within one call. During a longer outage, every new call could spend two minutes making the same discovery. A **circuit breaker** remembers recent failures across calls to the same client.

![The breaker opens after five failures and permits one probe after the cooldown](images/circuit-breaker.svg)

[Interactive version](diagrams/circuit-breaker/circuit-breaker.html)

- **Closed**, the normal state. Calls go through. The breaker counts failures in a row.
- **Open**, after 5 failures in a row. Calls fail immediately with `CircuitOpenError`, without touching the network, for 30 seconds.
- **Half-open**, after the cooldown. Exactly one test call goes through. If it works, the circuit closes. If it fails, it opens again for another 30 seconds.

Read `breaker.call(() => withRetry(request))` from the inside out. A page can use four attempts. Only the final result reaches the breaker. This also applies to the single half-open probe.

| What happens in sequence | What the breaker remembers |
| --- | --- |
| Four attempts fail on a page with 503 errors | One failed call |
| The next page request gets a 403 | The client still reports the error. The service answered, so the failure count resets to zero. |
| Five consecutive calls exhaust their retries | Opens on the fifth failed call |
| Another request comes 10 seconds later | Refused locally, zero HTTP requests |
| A request arrives after the cooldown | One caller probes. Other callers are refused while it runs. |

There is no timer that fetches the missed data for you. The next caller triggers the probe. A fresh CLI process also starts with a fresh breaker. Read [circuit-breaker.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/shared/circuit-breaker.ts) and [its tests](https://github.com/kskaman/ai-trading/blob/main/services/test/shared/circuit-breaker.test.ts) to see how passing in a fake clock lets a test move ahead 30 seconds in one line.

```powershell
npm.cmd --prefix services test -- test/shared/retry.test.ts test/shared/circuit-breaker.test.ts
```

## 3.6 Live data over a WebSocket

### Pull and push

A REST request **pulls** a batch of history. A **WebSocket** stays open so a provider can **push** messages as they become available. In this project the live client asks for minute bars. A minute with no eligible trades can have no message for that symbol.

Follow the exchange below once with your finger. A successful connection only tells you that the socket opened. You still need authentication and a subscription.

![A WebSocket session authenticates, subscribes, saves bars and recovers from a disconnect](images/stream-session.svg)

[Interactive version](diagrams/stream-session/stream-session.html)

The server sends `[{"T":"success","msg":"connected"}]`. The client sends credentials, waits for confirmation and subscribes to its symbols. A subscription acknowledgment starts the session. [alpaca-stream.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/alpaca-stream.ts) reads the `T` field to decide what to do with each JSON message.

### Connections drop

After a subscribed session closes, the client waits one second before reconnecting. A connection that fails before subscription increments a counter first. The waits then start at two seconds, double and stop growing at 60 seconds. Eight consecutive failures before subscription end the run. A subscription resets the count even if the session never delivers a bar.

These are [stream protocol codes](https://docs.alpaca.markets/us/docs/streaming-market-data), separate from REST status codes. Our client closes on the fatal ones. For the others it logs the message and reconnects **if the socket closes**.

| Code | Meaning                                     | What the client does    |
| ---- | ------------------------------------------- | ----------------------- |
| 400 | invalid request | stop and inspect the message |
| 402 | authentication failed | stop and check credentials |
| 405 | symbol limit exceeded | stop and request fewer symbols |
| 409 | insufficient subscription | stop and check the feed |
| 406 | connection limit exceeded | log it and check for another client |
| 500 | server error | log it and wait for a close or recovery |

### What a successful reconnect misses

At 10:31 you receive the finished 10:30 bar. Your connection drops. After reconnecting, the next message you receive is stamped 10:34. You now have a working connection and **three possible gaps** at 10:31, 10:32 and 10:33.

1. Record the last bar actually **saved** per symbol. A printed bar may still be sitting in memory.
2. Check that trading was expected and that the provider normally publishes bars for this symbol in those minutes.
3. Re-fetch an overlapping range through REST using the same feed. For example, set `ALPACA_FEED=iex` for history if you were streaming IEX. Wait until the range is available and avoid simultaneous writes to the same file.
4. Rerun the gap check and rebuild features. Investigate anything that remains missing.

These are manual recovery steps here. The stream resubscribes, but has no automatic backfill or timer to detect a silent socket. It requests ordinary bars (`T="b"`). Alpaca can also issue [updated bars after late trades](https://docs.alpaca.markets/us/docs/real-time-stock-pricing-data). The client currently ignores those. If a revised close changes a previous decision, a backtest on corrected history alone will miss that discrepancy.

### What if a message is broken?

The client parses JSON, checks the bar's fields and calls `problemWith` before handing it to `onBar`. It catches malformed JSON and synchronous exceptions from that handler so another message can still arrive. That guard does not repair a dropped row or handle a later failed disk write. The [fake server tests](https://github.com/kskaman/ai-trading/blob/main/services/test/market-data/alpaca-stream.test.ts) let you replay connection failures offline.

### Try the practice stream

With Alpaca credentials configured, run the following command and wait for a bar. The [test feed](https://docs.alpaca.markets/us/docs/streaming-market-data) uses the fictional symbol `FAKEPACA` and works outside market hours.

```powershell
npm.cmd --prefix services run stream-bars -- --feed test --save
```

```text
Subscribed to minute bars for FAKEPACA
2026-12-25T06:04:00.000Z FAKEPACA O 132.65 H 136 L 132.12 C 134.65 V 205
Saved 1 bars to the lake
```

Look for three distinct events above. Subscribing confirms the handshake. Printing a bar confirms delivery. The save message confirms a completed batch. With `--save`, the command buffers bars in memory and queues writes one at a time, once a minute. Ctrl+C requests a final flush. A sudden crash can lose the pending batch. Without `--save` you only print bars.

The practice rows land under `raw/alpaca-test/1m/FAKEPACA/`. Python classifies every `alpaca` source as a US equity, so its regular-hours calendar is a poor test of coverage for this around-the-clock simulator. For a real IEX session, run `npm.cmd --prefix services run stream-bars -- --feed iex --symbols AAPL,MSFT` during trading hours.

## 3.7 Storing bars with Parquet and DuckDB

### Why keep both?

**Parquet** is a file format. It groups values by column, stores types and compresses the data. If your question is "Which symbol has the earliest bar?", you only need `symbol` and `ts`. A reader can skip the other columns. **DuckDB** is the query engine that reads those files and can write new ones. You can keep using the files when the process exits.

### Where the files go

```text
data/lake/raw/{source}/{interval}/{symbol}/{year}.parquet
data/lake/raw/alpaca-sip/1d/AAPL/2024.parquet
data/lake/raw/coinbase/1h/BTC-USD/2026.parquet
```

Splitting data into folders by the things you filter on is called **partitioning**. Reading one symbol means opening one folder, and updating 2026 rewrites only the 2026 file. `BTC/USD` can't be a folder name because of the slash, so the folder is `BTC-USD`. The real symbol is still stored inside the file.

### What happens when two rows have the same key?

Suppose one download contains a 10:31 close of 101. A later download has a corrected close of 101.25 at the same timestamp. Should there be two rows? Keeping both would invent an extra period and change every calculation that counts rows.

The writer groups bars by source, interval, symbol folder and UTC year. Inside each file, [lake-writer.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/lake-writer.ts) combines incoming rows with existing rows and keeps one per timestamp. Here is the SQL in simplified form.

```sql
COPY (
  SELECT * FROM (SELECT * FROM incoming UNION ALL BY NAME SELECT * FROM read_parquet('…/2024.parquet'))
  QUALIFY row_number() OVER (PARTITION BY ts ORDER BY ingested_at DESC) = 1
  ORDER BY ts
) TO '…/2024.parquet.tmp' (FORMAT parquet, COMPRESSION zstd)
```

Read it one operation at a time.

1. `UNION ALL BY NAME` stacks old and incoming rows, matching columns by name. Both 10:31 copies still exist.
2. `PARTITION BY ts` gives each timestamp its own group. `ORDER BY ingested_at DESC` puts the most recently written row first.
3. `row_number() = 1` keeps that first row. In our example, 101.25 wins. `ORDER BY ts` restores chronological order.
4. `COPY` writes compressed Parquet to a temporary file. A successful same-filesystem rename replaces the old file in one step. This is an **atomic** update of one file.

Replaying identical prices gives the same rows and prices. That is the useful **idempotence** here. The write time can change. "Last written" can also be a later download of an older provider version. Two conflicting copies in one batch share an ingestion time and have no tie-breaker. The file does not preserve revision history.

**One writer per file.** Two separate processes can both read the same old year and overwrite each other's updates. The stream's queue serializes only its own writes. Stop a saving stream before repairing the same partition. An atomic rename also cannot make a multi-year refresh appear all at once.

### Look inside the lake yourself

After the stock download in section 3.10, run `uv run --project research python` from the root. Paste this block into the Python prompt. It reads the existing files without changing them.

```python
import duckdb
from research.config import lake_dir

files = (lake_dir() / "raw/alpaca-sip/1d/AAPL/*.parquet").as_posix()
query = """
    SELECT source, symbol, "interval", count(*) AS rows_seen,
           count(DISTINCT ts) AS times_seen, min(ts) AS first_bar, max(ts) AS last_bar
    FROM read_parquet(?)
    GROUP BY source, symbol, "interval"
"""
print(duckdb.connect().execute(query, [files]).df().to_string(index=False))
```

Expect one group, equal row and distinct timestamp counts, and dates spanning the sessions you wanted. Equal counts rule out repeated timestamps within this group. They say nothing about absent timestamps. Type `exit()` to return to PowerShell.

### When a year becomes too much to rewrite

One year of daily bars is small. One year of individual trades, called **ticks**, can be expensive to rewrite each minute. The PDF discusses date partitions, specialized time-series stores and compression. Choose by measuring how many events you need to save per second, how long a typical query takes and how much delay you can tolerate.

For ticks, consider smaller daily partitions and appending batches that you merge later. Preserve event IDs or sequence numbers, venue, precise event time, receipt time, price, size and trade conditions. **Two real trades can share a timestamp.** Reusing our bar key would delete one. If you later add a nullable column, test a query across old and new files with [DuckDB’s `union_by_name` option](https://duckdb.org/docs/stable/data/multiple_files/combining_schemas). Keep missing values distinguishable from measured zeroes and record which schema each file uses.

## 3.8 Cleaning the data

Start with four decisions. The fourth is easy to overlook because there is no row to inspect.

| Situation | Example | Current behavior |
| --- | --- | --- |
| Invalid under this contract | High below the close, negative volume, infinite price | TypeScript rejects the row |
| Still changing | Current hourly candle is 20 minutes old | Historical fetch skips it for now |
| Suspicious | Huge price move or zero recorded volume | Python keeps the row and flags it when the rule fires |
| Absent | No 03:00 row between 02:00 and 04:00 | Python reports the gap separately |

A suspicious value can be the most important observation in a study. Chapter 2's **fat tails** mean very large moves can occur more often than a bell curve would suggest. Deleting every large loss can make a risky strategy look calm. Keep the evidence, decide what happened and record your decision.

### Impossible bars

The shared validator in [bar.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/bar.ts) checks the date and then applies these rules for our stocks and crypto pairs.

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

**Try to fool the validator.** Use `open=100, high=99, low=98, close=99, volume=10`. Every price is positive and high exceeds low. But the opening trade at 100 contradicts the high of 99. Now change the high to 151 and the close to 150. This second bar is possible. Investigating whether it actually happened takes more than one row.

### Outliers and the risk of measuring a move against itself

An **outlier** here is an unusually large move compared with recent moves in the same series. We measure a **log return** between closes as `ln(current / previous)`, where `ln` is the natural logarithm. It compares moves in proportion to price. Section 3.9 shows why these returns are handy over several bars.

A **z-score** usually counts how many standard deviations a value sits from the mean. Suppose a bad price jumps up and falls straight back. Including the jump in the average and spread can make the jump itself look ordinary. For the next several bars that inflated spread can hide a second error.

[quality.py](https://github.com/kskaman/ai-trading/blob/main/research/src/research/market_data/quality.py) uses the **previous** 50 log returns and a measure of spread that resists extreme observations.

1. Sort the past returns and take the middle value, the **median**.
2. Find the absolute distance from that median for each return.
3. Take the median of those distances. This is the **median absolute deviation**, or MAD.
4. Divide today's distance from the median by `1.4826 × MAD`. Flag either direction when the absolute score **exceeds 8**.

**Work a small example.** For clarity, use five earlier log returns in percentage units, `−2, −1, 0, 1, 2`. The median is 0. The distances are `2, 1, 0, 1, 2`, so MAD is 1. A new move of 12 scores `12 / 1.4826 ≈ 8.09`. A move of −12 gives the same absolute score. Using decimals throughout gives the same result.

Here is the calculation from the checker with the defaults written out. `shift(1)` puts the previous return on the current row **before** the rolling window is formed. To run this block with your own history, first load `bars` as in section 3.10.

```python
import numpy as np

out = bars.copy()
window, z_limit = 50, 8
log_return = np.log(out["close"]).diff()
previous = log_return.shift(1).rolling(window, min_periods=20)
center = previous.median()
mad = previous.apply(lambda x: np.nanmedian(np.abs(x - np.nanmedian(x))), raw=True)
z = (log_return - center) / (1.4826 * mad).replace(0, np.nan)
out['is_outlier'] = z.abs() > z_limit
```

The factor 1.4826 puts the MAD on a familiar standard-deviation scale for normal data. It comes from `1 / 0.67449`, as explained in the [SciPy MAD reference](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.median_abs_deviation.html). It does not tell you the probability that a market move is genuine.

**When does a false flag mean "we don't know"?** The actual window needs at least 20 prior returns, so the earliest possible flag is on the 22nd close. If the past returns are mostly identical, MAD can be zero. The code replaces that denominator with `NaN`, a missing numeric value. Both insufficient history and a zero MAD can leave `is_outlier=False` on a huge jump. A false flag alone gives no guarantee.

### Lab · One bad close, two alerts

In `investigate_flags`, row 32's close becomes 150 and its high becomes 151. Row 31 still closes at 101 and row 33 still closes at 100. Predict the two returns before looking at the output.

| Row | Calculation | Simple return | Flag |
| --- | --- | ---: | --- |
| 32 | 150 / 101 − 1 | +48.51% | Outlier |
| 33 | 100 / 150 − 1 | −33.33% | Outlier |
| 40 | Volume is set to 0 | Unchanged by the volume edit | Stale |

One wrong close affects both returns because it is today's numerator and tomorrow's denominator. It also changes later rolling windows. If you confirm the error, correct the underlying price and rebuild the derived table. Removing both flagged rows would discard the valid recovery price.

### Flags are questions

Here is an excerpt of the project's report for SPY, an exchange-traded fund that tracks the S&P 500 index.

```text
SPY 1d: 1755 bars 2020-01-02 to 2026-12-24 | 0 missing, 3 outliers, 0 stale
  outlier: 2020-03-09, close 276.32 (-7.1%)
  outlier: 2020-03-16, close 241.06 (-10.8%)
  outlier: 2025-04-09, close 548.62 (+10.5%)
  Each outlier is real news, a split, or a bad price: look it up.
```

How would you investigate March 16? First inspect March 13 and 17 for a quick reversal. Compare against another source using the same adjustments and trading hours. Check the broad market, corporate actions and the news available at that time. If other sources agree, keep the move. If a correction is confirmed, record its source and when it arrived. If you cannot resolve the discrepancy, mark the affected window and compare results with and without it.

Intraday bars add a complication. Here is part of a 15-minute AAPL report.

```text
AAPL 15m: 1529 bars 2026-12-01 to 2026-12-24 | 0 missing, 18 outliers, 0 stale
  outlier: 2026-12-02 09:30 New York, close 350.38 (-0.5%)
  outlier: 2026-12-03 04:00 New York, close 349.19 (-0.5%)
  outlier: 2026-12-03 09:30 New York, close 345.72 (-1.1%)
```

The opening minutes can behave very differently from the preceding quiet hours. A 0.5% move can therefore look extreme. A useful comparison is today's 09:30 bar against previous sessions' 09:30 bars, using New York time so daylight saving does not shift the comparison. Keep the history strictly earlier than today.

### What stale means here

The code sets `is_stale` when volume equals zero. It doesn't prove that no trade happened or that the price was copied. The crypto adapter also converts absent volume to zero, so missing information and a reported zero can look identical. Conversely, a delayed quote or a repeated price with positive volume can pass this rule. To detect a frozen feed, track the time since the last expected message separately.

### Missing bars need a calendar

`missing_bars()` constructs the timestamps expected **between the first and last observed rows**, then subtracts the ones you have.

| Market and interval | How the expected times are built | What to check |
| --- | --- | --- |
| Crypto | Step forward continuously from the first stamp, in UTC | Some exchanges omit intervals without trades. Check the venue before declaring an outage. |
| Daily stocks | Compare New York dates with the NYSE session calendar | A holiday is fine. A half day still counts as a session. |
| Intraday stocks | Take regular-session minutes from the calendar and round down to interval boundaries | A 15-minute regular session normally has 26 bars. Short sessions have fewer. Extra hours are outside this gap test. |

The intraday rule assumes the provider aligns bars the same way. Rounding 09:30 down to an hour gives 09:00. A provider that starts its hourly buckets at 09:30 would cause false alarms. A halt, a very quiet listing or no eligible trades on IEX can also explain missing rows.

**Blind spots.** If you ask for January through June and receive only March, this check can report zero gaps. Compare the first and last timestamps to the requested dates and the instrument's listing history. Check uniqueness and alignment separately. The feature builder uses every stored bar, including extended hours even though the regular-session gap check ignores those hours.

### Lab · The missing hour changes the question

In the local Coinbase sample, BTC/USD has closes of 47,159.99 at 16:00 UTC and 46,828.11 at 18:00 on 19 December 2026. The 17:00 stamp is absent. A similar gap in ETH/USD suggests a shared cause, which could be the venue, the provider or our collection process. The files alone cannot identify it.

Reproduce the same problem with smaller numbers in `lose_one_hour`.

| Stamp | Original close | What the damaged file contains |
| --- | ---: | ---: |
| 02:00 | 100 | 100 |
| 03:00 | 110 | Missing |
| 04:00 | 99 | 99 |

The 02:00 row's next observed return becomes `99 / 100 − 1 = −1%`. Its true next-hour return in the original data is `110 / 100 − 1 = +10%`. The 04:00 row's backward return is also affected. A rolling 20-row window can now cover 21 clock hours. A missing bar leaves **no blank row** in the saved feature table.

For a continuous hourly grid, the lab adds a check you can reuse. This is an extra research rule, separate from the current CLI.

```python
times = broken.index.to_series()
on_time = times.shift(-1) - times == pd.Timedelta(hours=1)
strict = table["target_return_next_1"].where(on_time)
```

`.where` keeps the return only where the condition is true. The answer at 02:00 becomes unknown. To check longer windows, confirm every expected step. For stocks, use the trading calendar so that Friday to Monday can be one session step. You can also split the series into continuous stretches and restart rolling windows after unexplained breaks.

**Why avoid a silent forward-fill?** Copying 100 into 03:00 invents a zero return followed by −1%. Copying the whole bar invents volume too. If you need a last known value to display a portfolio estimate, keep it in a separate field with a flag and its age. Avoid treating it as evidence that a trade occurred.

### Survivorship bias can survive every row check

Imagine two equally weighted stocks beginning at 100. One finishes at 120. The other falls to zero and disappears. With both included, the total goes from 200 to 120, a loss of 40%. Downloading only the survivor gives a gain of 20%. Both files could pass every price check for the dates they contain. In this example zero represents the final economic loss, outside the positive-price bar contract.

**Survivorship bias** arises when you choose past instruments using today's survivors. For an index study, get the membership that was effective on each date, ticker changes and the outcome when an instrument left. This is **point-in-time** information. A hand-picked list like AAPL, MSFT and SPY is useful for learning the pipeline. It cannot establish how a historical index strategy would have performed.

## 3.9 Turning bars into features and targets

A **feature** is a number you can calculate from information available by decision time. A **target** is the answer you will check later. A **signal** is a decision a strategy makes using its inputs. This chapter builds the first two. Even a perfectly calculated feature may have no value for predicting the future.

### Read a row like a researcher

Here is the daily AAPL bar we followed through the system, taken from the local SIP snapshot for 24 December 2026. The previous close was 342.43.

```text
open 343.575    high 345.83    low 342.6005    close 345.67    volume 12,941,256
```

The close is near the day's high. Is it also high compared with last week? With last month? [features.py](https://github.com/kskaman/ai-trading/blob/main/research/src/research/market_data/features.py) answers each question separately. Count the current bar as row 1 if it is your first observation. The last column gives the earliest possible result assuming valid data and a nonzero denominator.

| Input | What it measures | Value for this row | First possible row |
| --- | --- | ---: | ---: |
| `return_1` | Close versus one bar earlier | +0.9462% | 2 |
| `return_5` | Close versus five bars earlier | +5.1532% | 6 |
| `return_20` | Close versus twenty bars earlier | −2.7870% | 21 |
| `volatility_20` | Sample spread of 20 log returns, scaled to a year | 21.0352% | 21 |
| `price_vs_sma_50` | Distance from the mean of 50 closes | −0.0054% | 50 |
| `rsi_14` | Smoothed share of upward movement, on a 0–100 scale | 53.0499 | 15 |
| `volume_ratio_20` | Volume divided by the mean of 20 volumes | 0.2990 | 20 |
| `range_pct` | High minus low, divided by close | 0.9343% | 1 |
| `close_position` | Fraction of the way from low to high | 0.9505 | 1 |

Percentages in the table are for reading. The file stores fractions, so a return of `0.009462` means about 0.9462%. We can now tell a more precise story. Apple finished near the day's high and above its close five sessions ago, yet remained below its close twenty sessions ago. Those three observations are compatible.

### Returns and the direction of time

Write `C[t]` for the close at row `t`. The simple return over the last `n` bars is `C[t] / C[t−n] − 1`. A five-bar return needs six prices if you count both endpoints. For the AAPL example, calculate `345.67 / 328.73 − 1 ≈ 0.05153`. Using the close twenty bars earlier, 355.58, flips the sign.

Go back to `inspect_window` in the lab. This is how the same price change appears in two places.

| Bar label | Close | Return ending here | One-bar target starting here |
| --- | ---: | ---: | ---: |
| 02:00 | 100 | 0% | +10% |
| 03:00 | 110 | +10% | −10% |
| 04:00 | 99 | −10% | +1.01% |

At 02:00's **completed** bar, you can use its return ending at 100. The +10% answer only becomes known when the 03:00 bar closes. If you use that answer as an input, the model already has tomorrow's result.

**Chapter 2 in action.** Why doesn't +10% followed by −10% get you back to 100? You gain 10 on 100, then lose 11 on 110. To combine simple returns, multiply growth factors, `1.10 × 0.90 − 1 = −1%`. To combine log returns, add them, `ln(1.10) + ln(0.90) = ln(0.99) ≈ −0.01005`. Converting back with `exp(−0.01005) − 1` gives about −1%. The project reports simple returns as features and uses log returns for volatility and outlier checks.

### Volatility is about size, even when direction is unclear

Consider three log returns of −1%, 0% and +1%. Their mean is zero. The squared deviations in decimal units sum to `0.0002`. The **sample variance** divides that sum by `3 − 1`, giving `0.0001`. Take the square root for a **sample standard deviation** of 0.01, or 1%. A series of three zero returns has the same mean but zero volatility.

The project does this over the last 20 log returns, requiring 21 closes. It multiplies by the square root of the estimated bars per year. A daily standard deviation of 1% becomes `0.01 × √252 ≈ 15.87%` on the annual scale. This describes recent variability. It is neither an expected gain nor a limit on losses.

| Input series | `periods_per_year` uses |
| --- | --- |
| Daily equities | 252 |
| Daily crypto | 365 |
| Hourly crypto | 365 × 24 = 8,760 |
| Intraday equities | Median number of observed bars per New York date × 252 |

Why a square root? If successive returns have equal variance and no correlation with one another, their variances add. The square root turns variance back into standard deviation. Correlation, changing volatility and unequal time gaps weaken that simple interpretation. Chapter 2 calls the tendency for turbulent periods to come together **volatility clustering**. A rolling window summarizes the recent past. A fitted volatility model such as GARCH would involve a separate estimation and forecasting step.

!!! warning "A subtle way the future can enter a calculation"
    For intraday stocks, the CLI estimates bars per day using the **whole sample**. Suppose early days have 26 bars and later days have 52 after a feed change. If the median doubles, previously reported volatility increases by a factor of √2 even when those early prices stay the same. For a time-ordered study, fix the schedule in advance or estimate the scale from training history only and keep it fixed for the test period. The lab uses hourly crypto with a fixed scale.

### Trend and momentum

A **simple moving average** (SMA) gives each observation in a window equal weight. The last 50 AAPL closes here average 345.6885. The feature `345.67 / 345.6885 − 1` is very slightly negative. Measuring relative distance makes it easier to compare instruments with different price levels.

The **Relative Strength Index** (RSI) asks how much recent movement was upward. Here is the exact idea behind `rsi()`.

1. Take the change in price from the previous close. A change of +3 contributes 3 to gain and 0 to loss. A change of −2 contributes 0 to gain and 2 to loss.
2. Smooth gains and losses separately. Each new estimate gives the latest observation weight `1/14` and the previous estimate weight `13/14`. The code starts from the first change and waits for 14 changes before displaying a value. A charting tool with a different starting rule can disagree early on.
3. Calculate `100 × smoothed_gain / (smoothed_gain + smoothed_loss)`. If those averages are 3 and 2, RSI is 60. Gains alone give 100, losses alone give 0, and a completely flat history leaves the fraction undefined.

An RSI of 60 describes the balance of past moves. It doesn't mean a 60% chance of the next price rising.

### Volume and the shape of a bar

- **Relative volume.** The 20-bar mean here is 43,282,346.3 shares. Divide 12,941,256 by that mean to get 0.299, about 30% of recent average activity. The mean includes the current bar. If you want to compare against the **previous** 20 bars, shift the baseline back by one row. Compare session lengths before calling a short day unusually quiet.
- **Range.** `(345.83 − 342.6005) / 345.67 ≈ 0.009343`. The high and low are about 0.93% of the closing price apart. A wide range can coexist with a tiny close-to-close move.
- **Close position.** `(345.67 − 342.6005) / (345.83 − 342.6005) ≈ 0.9505`. The close is about 95% of the way up the range. If high equals low, there is no range. The feature stays missing. Setting it to zero would falsely imply the close was at the bottom of a meaningful range.

### Lab · How much of a table can you actually use?

The first rows where a calculation lacks history are its **warm-up** period. With 60 lab bars, the first complete set of inputs is on bar 50. Counting 50 through 60 gives **11 rows**. For a five-bar target you need another five closes. The last possible training example is bar 55. That leaves **six** examples, bars 50 through 55. Python counts from zero, so these are positions 49 through 54.

The final five rows have unknown five-bar answers. Keep their usable inputs for future predictions. Calling `dropna()` on the entire saved table would also discard the newest row every time you tried to make a live prediction.

### Which columns belong in a model?

The CLI writes one file per symbol to `data/lake/features/{source}/{interval}/{symbol_dir}.parquet`. Each row has five OHLCV values, two flags, nine features and two targets, with `ts` as the index. The CLI prints missing timestamps separately. It keeps flagged rows in every calculation.

This short example starts from the research functions, so the **only** candidate inputs come from `build_features`. Run it at the Python prompt after the stock example in section 3.10.

```python
from research.market_data.lake_reader import read_bars
from research.market_data.features import build_features, build_targets

bars = read_bars("alpaca-sip", "AAPL", "1d")
X = build_features(bars, periods=252)
y = build_targets(bars)["target_return_next_5"]
complete = X.notna().all(axis=1)
labelled = complete & y.notna()
X_trainable, y_trainable = X.loc[labelled], y.loc[labelled]
print("Rows with inputs and answers", len(X_trainable))
print("Newest row has all inputs", bool(complete.iloc[-1]))
print(X.tail(1).T)
```

`X` contains inputs. `y` holds the answer. This only checks for missing numbers. You still need to check gaps, flags and decision times. If you load the combined file instead, explicitly select the nine input names. Dropping just one target leaves the other one in the table.

### Lab · Catch a model using tomorrow's price

**Look-ahead bias** means information from the future affected an earlier decision. A rolling average that includes today's close is reasonable **after** that bar is available. To decide before it finishes, use only previous finished bars. A centered rolling window quietly includes future rows. So does a mean calculated on the entire dataset.

In `change_the_future`, we freeze history through the row labelled 02:00. We edit the next close from 110 to 120. Run the lab again and look for these lines.

```text
All 9 features agree through 2024-01-03 02:00:00+00:00
The one-bar answer changes from +10.00% to +20.00%
```

[The project's test](https://github.com/kskaman/ai-trading/blob/main/research/tests/test_features.py) makes a similar change to a whole block of future bars and compares all earlier features. It holds the annualization factor fixed. That is why it cannot detect the full-sample calendar issue above. Test the entire preparation process too, including normalization, joins, revised history and the list of instruments.

**Try to break the test.** In a scratch copy of the lab, immediately before `assert_frame_equal`, add these two lines.

```python
before["leak"] = bars["close"].shift(-1)
after["leak"] = changed["close"].shift(-1)
```

The assertion should fail. On the last supposedly frozen row, `leak` went from 110 to 120. Remove those lines and rerun. This is a useful way to verify that a test can actually catch the error it claims to detect.

### A correct target can still give an unrealistic backtest

`target_return_next_1` measures the next close relative to this close. Suppose today's close is 100, tomorrow opens at 108 and closes at 110. The target is +10%. If you needed today's final close before deciding and your simulated entry was tomorrow's open, the move from entry to exit is only `110 / 108 − 1 ≈ 1.85%` before trading costs. Chapter 1's spread and execution delay matter again.

There is a second boundary when you split history for training and testing. If training ends on bar 50, a five-bar target at bar 48 uses bar 53, inside the test period. With answers allowed only through bar 50, bar 45 is the last eligible training row. Adjacent five-bar answers also share four intervals, so a count of rows overstates the number of independent experiments.

## 3.10 Run the whole chapter

Start in the repository root. Choose the offline lab, crypto, stocks or all three. If you already have data, you can skip the download and start with the matching Python command. The fetch command merges into existing raw partitions. The build command replaces each selected symbol's feature file.

### Set up a fresh checkout

```powershell
uv sync --project research --all-groups
npm.cmd --prefix services install
```

Python 3.12 and uv are enough for the lab. The TypeScript commands also need Node 22 or newer. For stocks, copy the template if needed and fill in the two Alpaca credentials in the root `.env` file.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

If you want a separate practice lake, open a fresh PowerShell session and run `$env:LAKE_DIR = 'data/chapter3-practice'` before both the fetch and build commands. Closing that shell discards the override. All paths below assume the default folder unless you chose another one.

### Path A · No provider account or price files

```powershell
uv run --project research python book/03-market-data/lab.py
```

You should see 60 bars, 11 complete input rows, six with five-bar answers, a missing 03:00 stamp, two flagged returns after the price edit and nine unchanged inputs in the final experiment. No local lake is required.

### Path B · Public hourly crypto candles

The examples assume the default `CRYPTO_EXCHANGE=coinbase`. These two commands need internet for the first step and no exchange account.

```powershell
npm.cmd --prefix services run fetch-bars -- --source crypto --symbols BTC/USD --interval 1h --start 2026-11-01 --end 2026-12-01
uv run --project research python -m research.cli.build_features --source coinbase --interval 1h --symbols BTC/USD
```

Notice the change of name. `crypto` selects a client. `coinbase` names the actual source stored by that client. Look for `features/coinbase/1h/BTC-USD.parquet`. In a fresh lake with complete hourly data you would have 30 × 24 = 720 November rows. A different count is a reason to inspect coverage and pre-existing files.

### Path C · Daily stock history

The commands assume `ALPACA_FEED=sip`. If you chose `iex`, read `alpaca-iex` in the Python command and inspection examples.

```powershell
npm.cmd --prefix services run fetch-bars -- --symbols AAPL,MSFT,SPY --interval 1d --start 2020-01-01
uv run --project research python -m research.cli.build_features --source alpaca-sip --interval 1d --symbols AAPL,MSFT,SPY
```

For each symbol look for a date range, counts of missing, outlier and stale observations, and a file path. The report previews at most five missing times and five outliers. To see all findings, start `uv run --project research python` and paste this block.

```python
import pandas as pd
from research.config import lake_dir
from research.market_data.lake_reader import read_bars
from research.market_data.quality import check

bars = read_bars("alpaca-sip", "AAPL", "1d")
flagged, report = check(bars, "1d", "equity")
print(report.summary())
print(report.missing.tolist())
print(report.outliers.to_string())
print(flagged.loc[flagged["is_stale"]].to_string())
path = lake_dir() / "features/alpaca-sip/1d/AAPL.parquet"
saved = pd.read_parquet(path)
print(saved.tail(3).T.to_string())
assert saved.index.equals(bars.index)
assert saved.index.is_unique and saved.index.is_monotonic_increasing
assert saved["target_return_next_1"].isna().iloc[-1]
assert saved["target_return_next_5"].tail(5).isna().all()
```

The assertions check row alignment, ordering, uniqueness and unknown future answers. They say nothing about a correction to an existing price. To check the feature calculations, compare the saved inputs with a fresh calculation on the same raw bars in that Python session.

```python
from research.market_data.features import build_features

rebuilt = build_features(bars, 252)
pd.testing.assert_frame_equal(saved[rebuilt.columns], rebuilt)
print("Saved daily features match the raw bars.")
```

Type `exit()`. For the next regular update, omit `--start` and rerun the matching feature build. The second step matters because new closes fill in earlier unknown targets.

```powershell
npm.cmd --prefix services run fetch-bars -- --symbols AAPL,MSFT,SPY --interval 1d
uv run --project research python -m research.cli.build_features --source alpaca-sip --interval 1d --symbols AAPL,MSFT,SPY
```

### Troubleshooting by symptom

| Symptom | First thing to check |
| --- | --- |
| `nothing stored yet` | Supply `--start` on the first fetch for each source, symbol and interval. |
| HTTP 403 | Check feed permissions, credentials and the requested end time. Check whether an environment override changed the feed. |
| `no new bars` | Check the last stored timestamp, the 20-minute SIP cap, the fixed closing rule and market holidays. |
| Python finds no bars | Match `LAKE_DIR`, source and interval. Use `BTC/USD` as the symbol argument even though the folder is `BTC-USD`. |
| A symbol fails but other files appear | Check the error for that symbol and rerun it. A previously saved feature file may still be there from an older run. |
| All 50-bar averages are blank | Count the available bars. Fetch more history before the first date you want to evaluate. |
| Suspicious results with no quality flags | Check requested date coverage, the adjustment policy, decision times, targets and whether a baseline had enough history. |

### Run the checks without a live feed

```powershell
npm.cmd --prefix services test
npm.cmd --prefix services run typecheck
uv run --project research --group dev python -m pytest research/tests
```

The service tests simulate requests, dropped connections and repeated writes. Python tests exercise calendars, flags, feature timing and the file contract. Passing these tests checks the tested behavior. It cannot establish whether a particular provider delivered every expected bar today.

## 3.11 Going further with the book's feature ideas

The PDF's last pages introduce additional features and other sources of information. These are **extensions to try**. They are separate from the nine columns the CLI currently builds.

### One extra input, one question

Start with a question you can describe before looking at performance. For example, "Has the last week been unusually volatile relative to the last three months?" A candidate feature divides the standard deviation of five log returns by that of sixty. You need 61 closes and a nonzero long-window estimate. A value of 2 means the short estimate is twice the long estimate. Both windows include recent observations, so they overlap.

Try this with the AAPL data from path C in a new Python session. The shorter history alone might make the ratio jump around. Inspect the underlying values before attributing a change to market conditions.

```python
import numpy as np
from research.market_data.lake_reader import read_bars

bars = read_bars("alpaca-sip", "AAPL", "1d")
r = np.log(bars["close"]).diff()
slow = r.rolling(60).std()
ratio = r.rolling(5).std() / slow.where(slow > 0)
print(ratio.tail())
```

Here are other ways to turn the PDF's feature families into testable questions.

| Question | Candidate calculation | Check before trusting it |
| --- | --- | --- |
| Is short-term price movement stronger than the longer trend? | Compare a fast and slow moving average. MACD subtracts a 26-bar exponential average from a 12-bar one and smooths that difference for a signal line. | The raw difference has price units. Comparing stocks with very different price levels needs care. |
| Did the stock move around inside the bar and end where it started? | Range-based volatility estimators such as Garman–Klass use the high, low, open and close. | A jump from yesterday's close to today's open can be invisible inside today's range. |
| Was more volume recorded on rising bars? | On-balance volume adds volume on up closes and subtracts it on down closes. A money flow index weights volume by a representative bar price. | The sign comes from a bar price change. It does not identify which party initiated each trade. |
| Where did we close relative to actual trading prices? | Trade-level volume-weighted average price (VWAP) is the sum of price × size divided by total size. | Decide when to reset the calculation. A bar-based typical price is an approximation. |
| Is this close unusual within its recent range of prices? | A Bollinger band uses a moving average plus or minus a multiple of rolling standard deviation. | A price can lie outside the bands. Handle zero width explicitly. |

**Back to DEMO.** From section 3.1, `(100×100 + 102×50 + 99×25 + 101×25) / 200 = 100.50`. The high-low-close average is `(102 + 99 + 101) / 3 ≈ 100.67`. The bar lost the number of shares traded at each price. That is why those averages differ.

### Decide what "unusual" means

- **Centering** compares a value with a reference level. Subtract a trailing average or divide by it and subtract one. A mean calculated from the whole dataset would reveal something about the future.
- **Ranking through time** asks where today's value falls among the same stock's earlier observations. **Ranking across stocks** asks where it falls among peers available at the same decision time. If AAPL, MSFT and SPY returned +2%, −1% and +1%, AAPL ranks highest in that tiny group. The rank discards the size of the gap.
- **Decay** gives recent observations more influence. With a 20-bar half-life, an observation 20 bars further back has half the weight. Try a fast and a slow version and record both attempts.

The same five-bar change can appear under the names "return", "cumulative return" and "rate of change". Check the formula before treating them as independent evidence. Chapter 2's multiple-testing warning applies here. Trying dozens of features and publishing only the best one makes lucky results easier to mistake for a pattern. Record your trials and reserve a later period for evaluation.

### News, economic releases and other assets

For a news feature, **sentiment** is a score for how positive or negative a text sounds. Tag the company, remove repeated copies of the same story and record when the text arrived and when scoring finished. A score of +0.4 might be a deterioration if recent stories averaged +0.8. A day without coverage is different from a day with balanced coverage.

For economic data, a report about January may arrive in February and be revised in March. A February model can use only the version available then. For cross-asset data, use the latest available observation from each market. A daily stock bar and a daily crypto bar with the same printed date can finish hours apart.

**Try a timed join.** A headline is published at 14:29. The score reaches your system at 14:32. What can decisions at 14:30 and 14:35 see? This standalone example runs without provider data.

```python
import pandas as pd

decisions = pd.DataFrame({
    "symbol": ["DEMO", "DEMO"],
    "decision": pd.to_datetime(["2024-01-03 14:30", "2024-01-03 14:35"], utc=True),
})
scores = pd.DataFrame({
    "symbol": ["DEMO"],
    "available": pd.to_datetime(["2024-01-03 14:32"], utc=True),
    "sentiment": [0.8],
})
joined = pd.merge_asof(
    decisions.sort_values("decision"), scores.sort_values("available"),
    left_on="decision", right_on="available", by="symbol",
    direction="backward", tolerance=pd.Timedelta("30min"),
)
print(joined[["decision", "sentiment"]])
assert pd.isna(joined["sentiment"].iloc[0])
assert joined["sentiment"].iloc[1] == 0.8
```

A [backward as-of join](https://pandas.pydata.org/docs/reference/api/pandas.merge_asof.html) finds the most recent eligible score for that symbol at or before each decision. At 14:30 the answer is missing. At 14:35 it is 0.8. The 30-minute freshness limit is an example choice. Move availability to 14:36 and both decisions should lack a score. Change the second assertion accordingly. For a production study, preserve each revision and choose a freshness limit suited to the information.

## 3.12 Reading the PDF alongside this project

The page numbers below count from the PDF cover. The Python listings in *Intelligent Markets* describe a larger framework. These notes use the repository's own TypeScript and Python implementations. The distinctions below matter when you try the book's examples.

| PDF pages | What to compare | What to remember here |
| --- | --- | --- |
| 59–66 | Providers, REST, credentials and caching | The book combines account and data methods. Here the client reads prices only. The lake holds history between runs. There is no 60-second response cache. |
| 67–76 | WebSocket handlers and CCXT | The book includes trades, quotes and private exchange actions. This chapter handles live stock minute bars and public crypto candles. |
| 76–88 | Typed settings, dependency injection and interfaces | The book uses Python settings classes and a registry. Here constructors accept dependencies and `BarSource` defines the common operation. |
| 88–96 | Storage, querying, tick schemas and evolution | The book defines raw and curated tables and exports Parquet. Our code writes accepted bars directly to Parquet and adds quality flags to the feature file. |
| 96–99 | Outliers, missing data and survivorship | Compare the reference window, the treatment of holidays and how bad rows affect later calculations. |
| 100–105 | Feature families and forward returns | Separate functions compute inputs and targets. Both end up in one saved table, so select inputs deliberately. |
| 106–107 | Sentiment, macroeconomic releases and cross-asset features | Use availability times. The timed join above is a standalone exercise. |

### Five details worth checking in the listings

1. **A default can override your intention** (PDF p. 62). The book combines a Boolean argument and an environment setting with `or`. The default true argument wins even if the environment says false. Both have to be false to turn that flag off. Our chapter has no order submission or trading-mode switch.
2. **An attempt and a call have different meanings** (pp. 63–64). The listing catches every exception and counts every retry toward the breaker. Four failed attempts on a single page count four times there. The local client normally counts one exhausted request.
3. **A threshold can be unreachable** (pp. 97–98). The listing includes the candidate return in a window of at most 50 values and tests for more than 10 sample standard deviations. Even a single extreme value against 49 identical others scores only `49 / √50 ≈ 6.93`, the maximum for that window. A prior-only baseline avoids this trap. The listing's default stale rule also tests for volume strictly below zero when its multiplier is zero.
4. **A fill limit can fill part of a large gap** (pp. 98–99). A daily resample includes weekends. A forward-fill limit of five can copy the first five rows of a seven-row hole. That is different from filling only holes whose total length is at most five.
5. **The decision time determines the shift** (pp. 101–105). To flag a surprise against history, exclude the observation from its baseline. To describe a just-completed bar, you may include it once it arrives. To calculate a future answer, shift in the other direction and keep that column out of the inputs.

### Why the architecture chapter matters later

The book's container can create one **singleton** shared by the program or a fresh **transient** instance for each request. Sharing a data client lets calls see the same circuit breaker. Sharing a strategy with leftover holdings across two simulated runs could contaminate the second run. Here the command constructs dependencies directly, so you can see which state survives each call.

The book also sketches two future interfaces. A model learns from inputs and targets in `fit` and produces estimates in `predict`. A strategy turns information into signals in `generate_signals`. Recording names, versions and parameters helps reproduce a run. Chapter 3's contribution is to give those later components a table whose origin, units and timing you can explain.

## Practice and self-check

| Task | How to check your answer |
| --- | --- |
| Rebuild DEMO with the middle two trades swapped. | OHLCV and VWAP stay the same. The order in which the high and low occurred changes. |
| Delete the first three rows in a scratch copy of the lab's data. | The interior gap report can stay empty. Compare the actual first timestamp with your requested start. |
| Compare SIP and IEX volumes for the same symbol and dates. | Measure both raw volume and each feed's own 20-bar ratio. A constant multiplier cancels in a ratio. A varying market share does not. |
| Add ten-bar momentum to a scratch feature table with `close.pct_change(10)`. | The first ten values should be missing. Verify the eleventh by hand and repeat the future-edit test. |
| Design a test for a late correction. | Deliver an original and a revised bar with the same key. Check that the later version wins and the count stays one. Also test both arriving in a single batch. |
| Design a test for a silent stream. | Simulate an open socket with no messages. Distinguish a quiet symbol, a closed market and a dead connection before deciding when to reconnect. |

**Before moving to Chapter 4**, pick one saved row. Explain what it measures, when you could first use it, where its prices came from, which calculations cross gaps, and when each answer became known. If you can also reproduce a feature by hand and show that changing tomorrow leaves today's inputs unchanged, you have a concrete way to review the next strategy.

## Glossary

| Term                 | Meaning                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| Bar / candle         | One time slice of trading, described by open, high, low, close and volume                       |
| OHLCV                | Open, high, low, close, volume                                                                  |
| Interval             | The time a bar covers, such as a minute or a day                                         |
| SIP                  | The combined feed of every US stock exchange                                                    |
| IEX                  | A single US stock exchange, and Alpaca's free real-time feed                                    |
| Split | A change in how many shares represent the same ownership stake |
| Quote | A displayed price and size offered to buy or sell |
| Spread | Best ask minus best bid |
| Tick data | Individual events such as trades or quote changes |
| Session | A trading period defined by the market calendar |
| Adjustment | Recalculating earlier observations for an event such as a split |
| Backtest | A simulation of how rules would have behaved on past data |
| REST API             | Ask-and-answer HTTP interface                                                                   |
| Pagination           | Fetching a large result one page at a time with a token                                         |
| WebSocket            | A connection that stays open so the server can push messages                                    |
| Exponential backoff  | Waiting twice as long after each failure before retrying                                        |
| Jitter               | Random extra wait so clients don't retry in lockstep                                            |
| Circuit breaker      | A guard that stops calling a failing service for a while                                        |
| Dependency injection | Handing a component what it needs (a clock, a fetch function) instead of letting it create them |
| Data lake            | A folder of data files with agreed names and formats                                            |
| Raw zone             | Files holding accepted and standardized provider bars                            |
| Partitioning         | Splitting data into folders by the fields you filter on                                         |
| Parquet              | A compressed, column-by-column file format for tables                                           |
| DuckDB               | A SQL database that runs inside your program and reads Parquet                                  |
| Idempotent           | Repeating the operation preserves the intended result                                    |
| Atomic write         | A file update that readers see entirely or not at all                                           |
| Lineage              | A record of where each piece of data came from                                                  |
| Outlier              | A move far larger than the symbol's recent moves                                                |
| MAD                  | Median absolute deviation, a spread measure that one extreme value barely moves                 |
| Forward-fill         | Copying the last known value into a gap                                                         |
| Survivorship bias    | Distortion from selecting past instruments using later survival                                |
| Point-in-time data   | Data as it was known on each past date                                                          |
| Feature              | A number derived from data that a model can learn from                                          |
| Target               | The future value a model is trained to predict                                                  |
| Look-ahead bias      | Accidentally using future information in a feature or decision                                  |
| Volatility           | How much returns jump around, usually scaled to a year                                          |
| Simple return | Change in price divided by the starting price |
| Log return | Natural logarithm of the ratio of ending price to starting price |
| Rolling window | A group of recent observations that moves forward one row at a time |
| Warm-up | The early rows before a calculation has enough history |
| NaN | A missing or undefined numeric value |
| Horizon | How far ahead a target looks, measured in bars or time |
| As-of join | Matching each decision with the latest eligible information available at that time |
| Revision | A later change to an observation that was already published |

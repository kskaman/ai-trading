# Chapter 1 · Market data

A trading agent decides what to buy and sell by looking at prices. Before we can build one, we need a program that collects those prices, stores them and prepares them for the agent.

You can read this chapter without running anything. We'll start with a version that is almost too simple, then add to it each time something would break.

## 1.1 What we are collecting

A busy stock like Apple can trade thousands of times in a minute. Instead of storing every trade, we store a summary of each slice of time, called a **bar**. Here is Apple's bar for one day, 24 December 2026:

| Open | High | Low | Close | Volume |
| ---: | ---: | ---: | ---: | ---: |
| 343.58 | 345.83 | 342.60 | 345.67 | 12,941,256 |
| first price | highest price | lowest price | last price | shares traded |

A bar can also cover an hour or a minute. Six years of daily prices for one stock is a list of about 1,750 rows like this one.

## 1.2 The simplest version

```text
bars = ask the provider for Apple's prices
save bars to a file

later:
bars = read the file
give bars to the strategy
```

A **provider** is a company that sends prices over the internet. We use Alpaca for US stocks and Coinbase for crypto.

On a good day, those five lines would be enough. The rest of the chapter deals with the other days:

| Problem | What we add | Section |
| --- | --- | --- |
| Every provider sends data in its own format | One common shape, `Bar` | 1.3 |
| The internet fails | Retries | 1.4 |
| Some bars are unfinished or impossible | A check before saving | 1.5 |
| Downloading twice creates duplicates | A careful way of saving | 1.6 |
| Some bars are missing or look strange | A quality report | 1.7 |
| Raw prices don't say much on their own | Features | 1.8 |

With all of that added, the system looks like this:

![Prices go from the providers through checks into files, then Python adds quality flags and features](images/pipeline.svg)

The left half talks to the internet and is written in TypeScript. The right half does the calculations in Python. They share nothing except the files on disk: TypeScript writes them and Python reads them, so you can redo a calculation as often as you like without downloading the prices again.

## 1.3 One shape for every provider

Alpaca calls the closing price `c`. Coinbase's data reaches us as a list of six numbers, with the close in fifth place. We don't want the rest of the program to know or care about that, so each provider gets a small translator that turns its format into ours:

```ts
interface Bar {
    source: string;     // who sent it, such as "alpaca-sip" or "coinbase"
    symbol: string;     // "AAPL"
    interval: Interval; // "1d" for a day, "1h" for an hour
    ts: Date;           // when the bar STARTED
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}
```

To add another provider, we write another translator and leave everything else alone.

The `source` field is there because two feeds can give different numbers for the same stock. Alpaca offers prices from the whole US market (called SIP) or from a single exchange (IEX). On 24 December the whole market traded 12.9 million Apple shares, and IEX saw 0.45 million of them. If we mixed the two, it would look as if trading had collapsed overnight.

The shape is defined in [bar.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/bar.ts). The translators are [alpaca-rest.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/alpaca-rest.ts) and [ccxt-candles.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/ccxt-candles.ts).

## 1.4 When the internet fails

Some failures go away if you ask again. If the provider was slow or busy, the code tries up to four times and waits longer after each attempt: about half a second, then one second, then two. This is called a **retry**. Other failures don't go away. If your key is wrong, it will still be wrong in two seconds, so the code stops and tells you.

Retrying gets slow when the provider is down for a long time, because every request goes through all four attempts. After five requests in a row have failed, the code stops asking for 30 seconds, then sends one request to see if the provider is back. That's a **circuit breaker**, named after the switch that cuts the power in a house when something is wrong.

These two live in [retry.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/shared/retry.ts) and [circuit-breaker.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/shared/circuit-breaker.ts).

## 1.5 Checking a bar before saving it

At 10:30, the bar for 10:00 to 11:00 is only half done. Its "close" is just the latest price, and it will change. We skip a bar like that until its hour is over:

```ts
start of the bar + length of the bar <= now
```

We also reject bars that can't be true. A price can't be negative, and the high can't be lower than the close.

A 10% jump in one day is different. It could be a mistake, or it could be the most important day of the year, so we save it and look at it later, in section 1.7.

Both checks are in [bar.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/bar.ts), as `isClosed` and `problemWith`.

## 1.6 Saving without duplicates

Each symbol gets a folder, with one file per year:

```text
data/lake/raw/alpaca-sip/1d/AAPL/2026.parquet
              source     |  |    year
                         |  symbol
                         interval
```

**Parquet** is a file format for tables, a bit like a spreadsheet made for programs.

Suppose you download the same week twice. If the code simply added rows to the end of the file, every day of that week would be in there twice, and an average over the file would count those days double. So it does this instead:

1. Read the rows already in the file.
2. Add the new rows.
3. If two rows have the same time, keep the one saved most recently.
4. Write the result to a temporary file, then swap it with the old one.

Because of step 3, you can repeat a download safely, and a corrected price replaces the wrong one. Step 4 protects the old file: if the program crashes while writing, only the temporary file is damaged.

The code is in [lake-writer.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/lake-writer.ts). TypeScript and Python both follow the list of columns in [raw-bars.json](https://github.com/kskaman/ai-trading/blob/main/contracts/raw-bars.json).

## 1.7 Checking what we saved

From here on the code is Python. It opens the saved files and looks for missing bars first. Suppose the 03:00 bar never arrived:

| Bar starts | Close |
| --- | ---: |
| 02:00 | 100 |
| 04:00 | 99 |

Code that compares each row with the next would say the price fell 1% in an hour, when two hours had passed. Nothing in the table gives this away. To catch it, the code lists the bars that should exist and compares that list with the ones that do. For stocks it uses the stock exchange's calendar, since a missing bar is normal on a Sunday but usually not on a Tuesday.

Next it looks for strange moves. It compares each move with the 50 before it, and if one is far bigger than usual, it marks the bar as an **outlier**. In six years of SPY, a fund that follows 500 large US companies, it marked three days. One of them was 16 March 2020, when SPY fell 10.8% in the Covid crash. That fall really happened, which is why the code marks a strange bar and leaves it in the file. A person has to decide what to do with it.

There are two problems these checks can't solve.

In 2020 Apple split each share into four, and the price went from about 499 to 129 overnight. Nobody lost money, but in the data it looks like a 74% crash. The outlier check could mark that day without knowing why. We avoid the problem by asking Alpaca for **split-adjusted** prices, which are already corrected.

The other is **survivorship bias**. If you only study companies that exist today, you've left out the ones that went bankrupt, and the past looks better than it was.

The checks are in [quality.py](https://github.com/kskaman/ai-trading/blob/main/research/src/research/market_data/quality.py).

## 1.8 Turning prices into features

If I tell you Apple closed at 345.67, you can't say whether that's high, or whether the price is rising. A **feature** is a number that answers a question like that. We calculate nine for every bar:

| Question | Features |
| --- | --- |
| How much has the price moved? | `return_1`, `return_5`, `return_20`: the change over the last 1, 5 and 20 bars |
| How bumpy has it been? | `volatility_20` |
| Is it above its usual level? | `price_vs_sma_50`: distance from the average of the last 50 closes |
| Have recent moves been mostly up? | `rsi_14`: 0 means all down, 100 means all up |
| Is trading busier than usual? | `volume_ratio_20` |
| What happened inside the bar? | `range_pct`: how wide it was. `close_position`: whether it ended near its high or its low |

Most of them take one line of code:

```python
f['return_5'] = close.pct_change(5)
f['price_vs_sma_50'] = close / close.rolling(50).mean() - 1
```

We also save two **targets**: how much the price moved over the *next* 1 and 5 bars. Later, a model will learn by looking at the features and trying to guess the target.

All of this is in [features.py](https://github.com/kskaman/ai-trading/blob/main/research/src/research/market_data/features.py).

## 1.9 Never use the future

When you test a strategy on old prices, the file already contains what happened next. If the strategy sees any of it by accident, the test looks brilliant and the strategy then loses money in real life. This is **look-ahead bias**, and it's the mistake to watch for most in this project.

It often starts with the time on a bar, because a bar is labelled with its start. The close on the bar labelled 10:00 is the price at 11:00, so a strategy that uses it "at 10:00" has seen an hour into the future. With daily bars it's 16 hours: the label says midnight in New York, and the market closes at 16:00.

The system has two rules to prevent this:

1. A bar can be used only after it ends.
2. Features look backwards, and only targets look forwards. Two separate functions make them, so they're hard to mix up.

A test checks the second rule by changing some future prices and recalculating. If a past feature changes too, it was looking ahead, and the test fails.

## 1.10 One bar, from start to finish

Here is what happens to Apple's bar for 24 December:

1. The code asks Alpaca for Apple's daily prices, and tries again if the request fails.
2. The translator turns Alpaca's format into our `Bar`.
3. The day is over and the numbers are possible, so the bar is kept.
4. It's saved in `AAPL/2026.parquet`, replacing any older copy.
5. Python finds no missing days, and the move isn't an outlier.
6. Python adds the nine features. The targets stay empty until the following days arrive.

Each symbol ends up with one table, with one row per bar, ready for the agent to use.

There is also a live version, [alpaca-stream.ts](https://github.com/kskaman/ai-trading/blob/main/services/src/market-data/alpaca-stream.ts), which receives each minute's bar as it happens. It uses the same `Bar` shape, rejects impossible bars in the same way, and can save to the same kind of files.

Bars do leave one thing out: the exact price you'd get. Buyers offer a slightly lower price (the **bid**) than sellers ask for (the **ask**). You pay that gap, the **spread**, each time you buy and then sell, and a test that trades at bar prices doesn't count it.

??? info "If you want to see it run"
    After the [one-time setup](../index.md#setting-up-once), these two commands do everything in this chapter. The first does steps 1 to 4, and the second does steps 5 and 6.

    ```powershell
    npm.cmd --prefix services run fetch-bars -- --symbols AAPL,MSFT,SPY --interval 1d --start 2020-01-01
    uv run --project research python -m research.cli.build_features --source alpaca-sip --interval 1d
    ```

import { ADVANCED_TA_HELP } from './indicators/advancedApi'

/** Default sample strategy: SMA crossover + overlay SMAs + RSI pane (uses `ta`). */
export const SAMPLE_STRATEGY_CODE = `${ADVANCED_TA_HELP}
export function strategy(bars) {
  const fastPeriod = 12;
  const slowPeriod = 48;
  const rsiPeriod = 14;
  const closes = bars.map((b) => b.close);
  const signals = [];
  const smaFast = ta.sma(closes, fastPeriod);
  const smaSlow = ta.sma(closes, slowPeriod);
  const rsi = ta.rsi(closes, rsiPeriod);

  let position = 0; // 0 flat, 1 long

  for (let i = 1; i < bars.length; i++) {
    const fast = smaFast[i];
    const slow = smaSlow[i];
    const prevFast = smaFast[i - 1];
    const prevSlow = smaSlow[i - 1];
    if (fast == null || slow == null || prevFast == null || prevSlow == null) {
      continue;
    }

    const crossedUp = prevFast <= prevSlow && fast > slow;
    const crossedDown = prevFast >= prevSlow && fast < slow;

    if (crossedUp && position === 0) {
      signals.push({ time: bars[i].time, side: 'buy', label: 'SMA↑' });
      position = 1;
    } else if (crossedDown && position === 1) {
      signals.push({ time: bars[i].time, side: 'sell', label: 'SMA↓' });
      position = 0;
    }
  }

  return {
    signals,
    indicators: [
      {
        id: 'sma-fast',
        title: 'SMA 12',
        values: smaFast,
        pane: 'overlay',
        visible: true,
        color: '#0369a1',
        lineWidth: 2,
      },
      {
        id: 'sma-slow',
        title: 'SMA 48',
        values: smaSlow,
        pane: 'overlay',
        visible: true,
        color: '#d97706',
        lineWidth: 2,
      },
      {
        id: 'rsi',
        title: 'RSI 14',
        values: rsi,
        pane: 'separate',
        paneId: 'rsi',
        visible: true,
        color: '#7c3aed',
        style: 'line',
        lineWidth: 2,
      },
    ],
  };
}
`

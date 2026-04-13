import type { RawMarketSnapshot } from '../shared/types';

export const mockSnapshots: RawMarketSnapshot[] = [
  {
    capturedAt: Date.now() - 2000,
    pageUrl: 'https://app.bullpen.fi/markets/btc-updown-5m-demo',
    marketTitle: 'Bitcoin Up or Down - Mock 4:00PM-4:05PM ET',
    timerText: '2m 10s remaining',
    sideLabels: ['UP 52¢', 'DOWN 48¢'],
    visibleTexts: ['Bitcoin Up or Down - Mock 4:00PM-4:05PM ET', 'UP 52¢', 'DOWN 48¢', 'Best Bid 51¢', 'Best Ask 53¢'],
    upPriceText: '52¢',
    downPriceText: '48¢',
    bestBidText: '51¢',
    bestAskText: '53¢',
    orderBookBidRows: [
      { label: 'Bid 51¢ 620 shares', priceText: '51¢', sizeText: '620 shares' },
      { label: 'Bid 50¢ 480 shares', priceText: '50¢', sizeText: '480 shares' },
      { label: 'Bid 49¢ 350 shares', priceText: '49¢', sizeText: '350 shares' }
    ],
    orderBookAskRows: [
      { label: 'Ask 53¢ 140 shares', priceText: '53¢', sizeText: '140 shares' },
      { label: 'Ask 54¢ 180 shares', priceText: '54¢', sizeText: '180 shares' },
      { label: 'Ask 55¢ 220 shares', priceText: '55¢', sizeText: '220 shares' }
    ],
    recentTradeRows: [
      { label: 'Buy 53¢ 70 shares 15:00:01', priceText: '53¢', sizeText: '70 shares', sideText: 'Buy' }
    ],
    positionText: 'Position Up 40 shares avg 49¢',
    openOrderText: 'Open order Sell Up 58¢ 40 shares',
    debugNotes: ['mock mode enabled']
  },
  {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/btc-updown-5m-demo',
    marketTitle: 'Bitcoin Up or Down - Mock 4:00PM-4:05PM ET',
    timerText: '2m 6s remaining',
    sideLabels: ['UP 57¢', 'DOWN 43¢'],
    visibleTexts: ['Bitcoin Up or Down - Mock 4:00PM-4:05PM ET', 'UP 57¢', 'DOWN 43¢', 'Best Bid 55¢', 'Best Ask 57¢'],
    upPriceText: '57¢',
    downPriceText: '43¢',
    bestBidText: '55¢',
    bestAskText: '57¢',
    orderBookBidRows: [
      { label: 'Bid 55¢ 990 shares', priceText: '55¢', sizeText: '990 shares' },
      { label: 'Bid 54¢ 730 shares', priceText: '54¢', sizeText: '730 shares' },
      { label: 'Bid 53¢ 650 shares', priceText: '53¢', sizeText: '650 shares' }
    ],
    orderBookAskRows: [
      { label: 'Ask 57¢ 90 shares', priceText: '57¢', sizeText: '90 shares' },
      { label: 'Ask 58¢ 110 shares', priceText: '58¢', sizeText: '110 shares' },
      { label: 'Ask 59¢ 140 shares', priceText: '59¢', sizeText: '140 shares' }
    ],
    recentTradeRows: [
      { label: 'Buy 57¢ 120 shares 15:00:03', priceText: '57¢', sizeText: '120 shares', sideText: 'Buy' },
      { label: 'Buy 56¢ 95 shares 15:00:02', priceText: '56¢', sizeText: '95 shares', sideText: 'Buy' }
    ],
    positionText: 'Position Up 40 shares avg 49¢',
    openOrderText: 'Open order Sell Up 58¢ 40 shares',
    debugNotes: ['mock mode enabled']
  }
];

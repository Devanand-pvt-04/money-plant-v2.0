import { describe, expect, it } from 'vitest';
import type { JsonRequest, Model } from '../../functions/ai-runner/model.ts';
import { checkReview, parseFacts, quotedFigures, quotedPercents, reviewRequest, runMonthReview, writeAmount } from '../../functions/ai-runner/month-review.ts';
import { SAMPLE_FACTS } from './sample.ts';

const good = {
  summary: 'You spent ₹58,400 against ₹95,000 coming in, so you kept ₹36,600. Budgets went ₹4,900 over, mostly on Food.',
  causes: [
    { category: 'Food', text: 'Swiggy took ₹6,100 over 14 orders, and one Meghana Foods bill was ₹2,300.', transactionIds: ['6f1c2b1e-0000-4000-8000-000000000001'] },
    { category: 'Shopping', text: 'An Amazon order of ₹5,499.', transactionIds: ['6f1c2b1e-0000-4000-8000-000000000004'] },
  ],
  habits: [
    { title: 'Weekends cost more', text: 'You spent ₹3,120 a day on weekends against ₹1,450 on weekdays, 2.2 times as much.' },
    { title: 'Small payments add up', text: '41 payments under ₹300 came to ₹6,350, 11% of your spending.' },
  ],
  wentWell: ['You kept 39% of what came in.'],
  tryNext: ['Keep Swiggy orders near your usual Food spend of ₹9,600.'],
};

const USD_FACTS = { ...SAMPLE_FACTS, currency: 'USD' };

describe('quotedFigures', () => {
  it('reads ₹ and Rs figures, with k, lakh and crore', () => {
    expect(quotedFigures('₹12,500 and Rs. 300, about ₹1.2 lakh or ₹14k, and ₹2 crore').map((f) => f.value)).toEqual([12_500, 300, 120_000, 14_000, 20_000_000]);
  });

  it('reads codes and currency words, and which currency each means', () => {
    expect(quotedFigures('AED 4,000 then 250 dirhams and $1,200', 'AED')).toEqual([
      { value: 4000, currencies: ['AED'] },
      { value: 1200, currencies: ['USD', 'AUD', 'CAD', 'SGD', 'NZD', 'HKD'] },
      { value: 250, currencies: ['AED'] },
    ]);
  });

  it('never reads an ordinary word or a count as an amount', () => {
    expect(quotedFigures('the 3 biggest days and 41 payments for 12 days')).toEqual([]);
  });
});

describe('quotedPercents', () => {
  it('reads percents', () => {
    expect(quotedPercents('11% of it, and 39 per cent kept')).toEqual([11, 39]);
  });
});

describe('writeAmount', () => {
  it('writes amounts in the facts currency, Indian grouping for rupees', () => {
    expect(writeAmount(1_250_000, 'INR')).toBe('₹12,50,000');
    expect(writeAmount(1_250_000, 'USD')).toBe('$1,250,000');
    expect(writeAmount(4000, 'AED')).toBe('AED 4,000');
  });
});

describe('checkReview', () => {
  it('keeps an answer that quotes only the facts, rounding allowed', () => {
    expect(checkReview(good, SAMPLE_FACTS)).toEqual(good);
    expect(checkReview({ summary: 'About ₹58k went out.', causes: [] }, SAMPLE_FACTS).summary).toBe('About ₹58k went out.');
  });

  it('drops section items with a made-up figure or percent, keeping the rest', () => {
    const result = checkReview(
      {
        ...good,
        habits: [...good.habits, { title: 'Late nights', text: '₹7,777 went out after 10 pm.' }, { title: 'Half', text: 'Half went in the first half, 50%.' }],
        wentWell: ['You kept 39% of what came in.', 'You kept 45%.'],
        tryNext: [],
      },
      SAMPLE_FACTS,
    );
    expect(result.habits).toEqual(good.habits);
    expect(result.wentWell).toEqual(['You kept 39% of what came in.']);
    expect(result.tryNext).toEqual([]);
  });

  it('fails a summary with a made-up figure or percent, so the job is retried', () => {
    expect(() => checkReview({ ...good, summary: 'You kept 80% of your income.' }, SAMPLE_FACTS)).toThrow('figure not in the facts');
    expect(() => checkReview({ ...good, summary: 'You saved ₹40,000.' }, SAMPLE_FACTS)).toThrow('figure not in the facts');
    expect(() => checkReview({ causes: [] }, SAMPLE_FACTS)).toThrow('no summary');
  });

  it('fails a summary that writes the right number in the wrong currency', () => {
    expect(() => checkReview({ ...good, summary: 'You spent ₹58,400.' }, USD_FACTS)).toThrow('figure not in the facts');
    expect(checkReview({ ...good, summary: 'You spent $58,400 and kept USD 36,600.' }, USD_FACTS).summary).toBe('You spent $58,400 and kept USD 36,600.');
  });

  it('drops causes with an unknown transaction, category or figure', () => {
    const result = checkReview(
      {
        summary: good.summary,
        causes: [
          { category: 'Food', text: 'Swiggy.', transactionIds: ['6f1c2b1e-0000-4000-8000-000000000099'] },
          { category: 'Travel', text: 'Trips.', transactionIds: [] },
          // An ID from another category's entries is not this cause's evidence.
          { category: 'Shopping', text: 'Amazon.', transactionIds: ['6f1c2b1e-0000-4000-8000-000000000001'] },
          { category: 'Shopping', text: 'Amazon took ₹7,777.', transactionIds: [] },
        ],
      },
      SAMPLE_FACTS,
    );
    expect(result.causes).toEqual([]);
    expect(result.habits).toEqual([]);
  });
});

describe('the month review job', () => {
  it('tells the model the currency and sends the facts as JSON', async () => {
    let sent: JsonRequest | null = null;
    const model: Model = {
      name: 'fake',
      json: async (request) => {
        sent = request;
        return good;
      },
    };
    expect(await runMonthReview(model, SAMPLE_FACTS)).toEqual(good);
    expect(JSON.parse(sent!.messages[1]!.content).month).toBe('October 2026');
    expect(sent!.messages[0]!.content).toContain('₹12,500');
    expect(reviewRequest(parseFacts(USD_FACTS)).messages[0]!.content).toContain('$12,500');
    await expect(runMonthReview(model, { month: 3 })).rejects.toThrow('bad payload');
  });

  it('refuses facts too large to be a month review', () => {
    expect(() => parseFacts({ ...SAMPLE_FACTS, biggest: Array.from({ length: 2000 }, () => ({ category: 'x'.repeat(20), spent: 1 })) })).toThrow('bad payload');
  });

  it('reads facts without a currency as rupees', () => {
    const { currency: _, ...old } = SAMPLE_FACTS;
    expect(parseFacts(old).currency).toBe('INR');
  });
});

describe('goals in the write-up (BUD-7, decision 0064)', () => {
  it('lets an idea quote a goal’s monthly set-aside, and still drops made-up figures', () => {
    const facts = { ...SAMPLE_FACTS, goals: [{ name: 'Goa trip', target: 40_000, saved: 10_000, behind: 4_000, monthly: 7_500, due: '2027-03-15' }] };
    const tryNext = ['Setting aside ₹7,500 a month gets Goa trip back on track by March.', 'Set aside ₹12,345 for Goa.'];
    expect(checkReview({ ...good, tryNext }, facts).tryNext).toEqual([tryNext[0]]);
  });
});

describe('money check-up in the write-up (NW-8, decision 0064)', () => {
  it('lets an idea quote the check-up percents, and still drops made-up ones', () => {
    const checkup = { score: 58, fixFirst: { title: 'Card use', aim: '30% of card limits or less', step: 'Pay part of the bill early.' }, emergencyMonths: 2.5, savingsPercent: 12, cardUsePercent: 64, debtPercent: 0, insurance: '1 of 2', budgetsKept: '3 of 4', aims: { emergencyMonths: 6, savingsPercent: 20, cardUsePercent: 30, debtPercent: 30 } };
    const tryNext = ['Your cards are at 64% of their limits; paying part of the bill early brings that under 30%.', 'Your savings rate is 37%.'];
    expect(checkReview({ ...good, tryNext }, { ...SAMPLE_FACTS, checkup }).tryNext).toEqual([tryNext[0]]);
  });
});

import { describe, expect, it } from 'vitest';
import { paise } from '@money-plant/core';
import { amountBand, shareableVpa, timeOfDay } from './ai';

describe('amountBand', () => {
  it('gives a rough band, never the exact amount', () => {
    expect(amountBand(paise(4_500), 'INR')).toBe('under ₹100');
    expect(amountBand(paise(45_000), 'INR')).toBe('₹100 to ₹500');
    expect(amountBand(paise(250_000), 'INR')).toBe('₹2,000 to ₹10,000');
    expect(amountBand(paise(-250_000), 'INR')).toBe('₹2,000 to ₹10,000');
    expect(amountBand(paise(9_000_000), 'INR')).toBe('over ₹50,000');
  });

  it("uses the amount's own currency", () => {
    expect(amountBand(paise(12_345), 'USD')).toBe('$100 to $500');
    expect(amountBand(paise(1_500), 'KWD')).toBe('under KWD 100');
    expect(amountBand(paise(1_500), 'JPY')).toBe('¥500 to ¥2,000');
  });
});

describe('timeOfDay', () => {
  it('names the part of the day', () => {
    expect(timeOfDay(8 * 60)).toBe('morning');
    expect(timeOfDay(13 * 60)).toBe('afternoon');
    expect(timeOfDay(19 * 60)).toBe('evening');
    expect(timeOfDay(23 * 60)).toBe('night');
    expect(timeOfDay(3 * 60)).toBe('night');
  });
});

describe('shareableVpa', () => {
  it('keeps phone numbers away from the AI', () => {
    expect(shareableVpa('9876543210@ybl')).toBeNull();
    expect(shareableVpa('Swiggy@AxisBank')).toBe('swiggy@axisbank');
    expect(shareableVpa(null)).toBeNull();
  });
});

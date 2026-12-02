import { describe, it, expect } from 'vitest';
import { contentTerms } from '../../src/retrieval/plainWording';

describe('contentTerms', () => {
  it('keeps the words that can name a subject, a hyphenated name as one, without the words of asking', () => {
    expect(contentTerms('Hey, do you remember the numbers we measured for Jev?')).toEqual(['numbers', 'measured', 'jev']);
    expect(contentTerms('what did we decide about catalog-worker retries')).toEqual(['decide', 'catalog-worker', 'retries']);
    expect(contentTerms("Jev's idle draw, jev again")).toEqual(['jev', 'idle', 'draw']);
    expect(contentTerms('is it on?')).toEqual([]);
  });
});

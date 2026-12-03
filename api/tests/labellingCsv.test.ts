import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../scripts/csv';

describe('labelling pack CSV', () => {
  it('round-trips commas, quotes and newlines inside fields', () => {
    const rows = [['id', 'headline'], ['a1', 'Govt proposes net metering charges, "mandatory" storage'], ['b2', 'two\nlines'], ['c3', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('reads a spreadsheet-style file with a header, blank trailing cells and CRLF or LF endings', () => {
    expect(parseCsv('a,b,c\r\n1,2,\r\n3,,x\n')).toEqual([['a', 'b', 'c'], ['1', '2', ''], ['3', '', 'x']]);
  });
});

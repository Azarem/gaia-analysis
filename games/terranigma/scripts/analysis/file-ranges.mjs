// The [start, end) ranges of a files.json entry. A split file (sound) has one per bank: it keeps to one half of the bank.
import { dataRanges, splitSize } from '@gaialabs/core';

export const fileRanges = (v) => (v.split ? dataRanges(v.start, splitSize(v.start, v.end), true) : [[v.start, v.end]]);

/** A size limit in megabytes, to one decimal and never above the limit itself: 9,485,760 is 9.4. */
export const megabytesDown = (bytes: number): number => Math.floor(bytes / 100_000) / 10;

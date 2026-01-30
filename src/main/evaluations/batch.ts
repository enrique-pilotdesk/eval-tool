/**
 * Batch Processing Module
 *
 * Extracted from evaluationRunner.ts - reusable batch processing logic.
 */

/**
 * Processes items in batches with parallel execution within each batch.
 *
 * @param items - Items to process
 * @param processor - Async function to process each item
 * @param batchSize - Number of items to process in parallel per batch
 * @param onBatchComplete - Optional callback after each batch completes
 */
export async function processBatch<T>(
  items: T[],
  processor: (item: T, index: number) => Promise<void>,
  batchSize = 3,
  onBatchComplete?: (completedCount: number, totalCount: number) => void
): Promise<void> {
  const total = items.length;

  for (let batchStart = 0; batchStart < total; batchStart += batchSize) {
    const batchEnd = Math.min(batchStart + batchSize, total);
    const batch = items.slice(batchStart, batchEnd);

    // Process batch items in parallel
    await Promise.all(
      batch.map((item, batchIndex) => processor(item, batchStart + batchIndex))
    );

    // Notify of batch completion
    if (onBatchComplete) {
      onBatchComplete(batchEnd, total);
    }
  }
}

/**
 * Processes items in batches with abort signal support.
 *
 * @param items - Items to process
 * @param processor - Async function to process each item
 * @param batchSize - Number of items to process in parallel per batch
 * @param abortSignal - Optional abort signal to stop processing
 * @param onBatchComplete - Optional callback after each batch completes
 * @returns Whether processing completed (true) or was aborted (false)
 */
export async function processBatchWithAbort<T>(
  items: T[],
  processor: (item: T, index: number) => Promise<void>,
  batchSize = 3,
  abortSignal?: AbortSignal,
  onBatchComplete?: (completedCount: number, totalCount: number) => void
): Promise<boolean> {
  const total = items.length;

  for (let batchStart = 0; batchStart < total; batchStart += batchSize) {
    // Check for abort before starting batch
    if (abortSignal?.aborted) {
      return false;
    }

    const batchEnd = Math.min(batchStart + batchSize, total);
    const batch = items.slice(batchStart, batchEnd);

    // Process batch items in parallel
    await Promise.all(
      batch.map((item, batchIndex) => processor(item, batchStart + batchIndex))
    );

    // Check for abort after batch
    if (abortSignal?.aborted) {
      return false;
    }

    // Notify of batch completion
    if (onBatchComplete) {
      onBatchComplete(batchEnd, total);
    }
  }

  return true;
}

/**
 * Gets indices that match a filter condition.
 * Useful for getting pending items from a results array.
 */
export function getFilteredIndices<T>(
  items: T[],
  filter: (item: T, index: number) => boolean
): number[] {
  return items
    .map((item, index) => (filter(item, index) ? index : -1))
    .filter((index) => index !== -1);
}

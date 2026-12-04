/**
 * Read options for a read that must see a write the caller has just made or
 * seen. The configured read preference defaults to `secondary`, which can lag
 * that write.
 */
export const FROM_PRIMARY = Object.freeze(
  /** @type {const} */ ({ readPreference: 'primary' })
)

const unsupportedTransaction = error =>
  /transaction numbers are only allowed on a replica set member or mongos|transactions? (?:are|is) not supported(?: on this deployment)?/i
    .test(error?.message || '');

module.exports = async function withTransactionFallback(session, operation) {
  try {
    return await session.withTransaction(() => operation(session));
  } catch (error) {
    if (!unsupportedTransaction(error)) throw error;
    return operation(null);
  }
};

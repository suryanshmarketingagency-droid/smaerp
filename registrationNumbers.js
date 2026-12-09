function formatRegistrationNumber(prefix, id, year = new Date().getUTCFullYear()) {
  return `${prefix}-${year}-${String(id).padStart(6, '0')}`;
}

function institutionPrefix(institutionType) {
  return {
    school: 'SCH',
    college: 'COL',
    institute: 'INS'
  }[institutionType] || 'SCH';
}

function formatFeeReceiptNumber(recordId, paymentNumber, year = new Date().getUTCFullYear()) {
  return `FEE-${year}-${String(recordId).padStart(6, '0')}-${String(paymentNumber).padStart(2, '0')}`;
}

module.exports = {
  formatRegistrationNumber,
  institutionPrefix,
  formatFeeReceiptNumber
};

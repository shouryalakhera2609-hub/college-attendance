function comparePresentLists(morningPresent, afternoonPresent) {
  const morning = new Set((morningPresent || []).map(String));
  const afternoon = new Set((afternoonPresent || []).map(String));
  return [...morning].filter(studentId => !afternoon.has(studentId));
}

function selectSecondAttendanceSession(sessions) {
  const sorted = [...sessions].sort((a, b) => {
    const aTime = new Date(a.submittedAt || a.createdAt || 0).getTime();
    const bTime = new Date(b.submittedAt || b.createdAt || 0).getTime();
    return aTime - bTime || (a.period || 0) - (b.period || 0) || String(a._id).localeCompare(String(b._id));
  });
  return sorted[1] || null;
}

module.exports = { comparePresentLists, selectSecondAttendanceSession };

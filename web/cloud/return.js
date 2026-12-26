// Somebody who is signed out and opens the page of an agent's link, <url>/#yes, lands there once they are in. What is after
// the # never reaches the server, so it is kept in this tab, and the page reads it when it opens (web/core.js takeReturnView).
if (location.hash.length > 1) {
  try {
    sessionStorage.setItem('openads-return', location.hash.slice(1));
  } catch {
    // storage is off: they land on Home, where the question is in the bar at the top
  }
}

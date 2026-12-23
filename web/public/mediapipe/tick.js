// A steady clock for the meeting backgrounds (web/src/meet/background.ts): timers in a worker keep running at full
// speed while the tab is in the background (e.g. while you share another window), page timers would slow to 1 per second.
let timer = 0;
onmessage = (e) => {
  clearInterval(timer);
  if (e.data > 0) timer = setInterval(() => postMessage(0), e.data);
};

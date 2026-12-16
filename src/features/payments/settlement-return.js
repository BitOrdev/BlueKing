// A room is eligible only after the server has verified its on-chain settlement.
// Do not treat a winner, transaction submission, refund, or expired room as settlement.
export const isSettledMatch = (room, game) =>
  !!room?.id &&
  game?.phase === "finished" &&
  room.payment?.status === "settled";

// One timer per confirmed room. The current room and wallet activity are checked
// again at execution, so a stale timer cannot discard a new room or interrupt a tx.
export function createSettlementReturn({
  read,
  onNotice,
  onReturn,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  delay = 2200,
}) {
  let id = null,
    timer = null,
    notified = false;
  function cancel() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    id = null;
    notified = false;
  }
  function update() {
    const state = read();
    if (!state.settled || !state.id) {
      cancel();
      return;
    }
    if (id !== state.id) {
      cancel();
      id = state.id;
    }
    if (state.busy || timer !== null) return;
    if (!notified) {
      notified = true;
      onNotice();
    }
    const scheduledId = id;
    timer = setTimer(
      () => {
        timer = null;
        const actual = read();
        if (
          !actual.settled ||
          actual.id !== scheduledId ||
          id !== scheduledId
        ) {
          cancel();
          return;
        }
        if (actual.busy) {
          update();
          return;
        }
        if (actual.motionRemaining > 0) {
          update();
          return;
        }
        cancel();
        onReturn(scheduledId);
      },
      delay + Math.max(0, state.motionRemaining || 0),
    );
  }
  return { update, cancel };
}

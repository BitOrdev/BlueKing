// Pure movement planning: a captured pawn waits on its square until the attacker
// actually lands. A forfeit or room reset is not a capture.
export function advanceDuration(from, to) {
  const steps =
    from.v < 0 || to.v - from.v > 12 ? 1 : Math.max(1, to.v - from.v);
  return Math.min(640, Math.max(240, steps * 100));
}
export function planPawnMotion(changes, routeIndex) {
  const advances = changes.filter(
    (t) => !t.forfeited && t.present && t.to.v > t.from.v,
  );
  return changes
    .map((t) => {
      if (t.forfeited || !t.present)
        return { ...t, kind: "instant", delay: 0, duration: 0 };
      if (t.to.v > t.from.v)
        return {
          ...t,
          kind: "advance",
          delay: 0,
          duration: advanceDuration(t.from, t.to),
          celebrate: t.to.v === 56 && t.from.v !== 56,
        };
      if (t.from.v >= 0 && t.from.v < 51 && t.to.v < 0) {
        const hit = advances.find(
          (x) =>
            x.to.v >= 0 &&
            x.to.v < 51 &&
            routeIndex(x.color, x.to.v) === routeIndex(t.color, t.from.v),
        );
        return {
          ...t,
          kind: "capture",
          delay: hit ? advanceDuration(hit.from, hit.to) : 0,
          duration: 690,
        };
      }
      return { ...t, kind: "reposition", delay: 0, duration: 180 };
    })
    .sort(
      (a, b) => Number(a.kind === "capture") - Number(b.kind === "capture"),
    );
}
// A restrained, rounded arc keeps the flight inside the board.
export function captureArc(from, to, t) {
  const midR = Math.max(0.25, Math.min(14, (from.r + to.r) / 2 - 2.2));
  const midC = Math.max(
    0.25,
    Math.min(14, (from.c + to.c) / 2 + (to.c >= from.c ? 0.8 : -0.8)),
  );
  const k = 1 - t;
  return {
    r: k * k * from.r + 2 * k * t * midR + t * t * to.r,
    c: k * k * from.c + 2 * k * t * midC + t * t * to.c,
  };
}
// Settlement presentation is independent of whether the viewer won or lost.
export function settlementPresentation(payment, phase) {
  if (!payment || phase !== "finished") return null;
  if (payment.status === "settled")
    return {
      state: "settled",
      label: "Settlement confirmed",
      detail:
        "The winner’s prize and the platform fee have been paid on-chain.",
      canSubmit: false,
    };
  if (payment.status === "refundable")
    return {
      state: "refundable",
      label: "Settlement window expired",
      detail:
        "The escrow refund window is open. Review the match escrow to claim an eligible refund.",
      canSubmit: false,
    };
  if (payment.status === "awaiting_settlement") {
    const canSubmit = !!payment.canSettle && !!payment.resultSignature;
    return {
      state: "pending",
      label: "Manual settlement required",
      detail: canSubmit
        ? "The verified result is ready. Any participant can submit settlement and confirm it in their wallet (" +
          (payment.mode === "mainnet" ? "Base ETH" : "test ETH") +
          " gas required). Only one successful transaction is needed."
        : "Waiting for the verified settlement authorization. Refresh to check the latest status.",
      canSubmit,
    };
  }
  return {
    state: "pending",
    label: "Verifying match result",
    detail: "Refresh to check the verified result and escrow status.",
    canSubmit: false,
  };
}

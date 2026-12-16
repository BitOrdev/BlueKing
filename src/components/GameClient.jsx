"use client";

import { useEffect } from "react";

// Load the existing DOM controller only once the persistent game shell is
// mounted in the browser. Native module caching also prevents a duplicate
// bootstrap when React re-runs effects in development Strict Mode.
let controller;
export default function GameClient() {
  useEffect(() => {
    controller ??= import("../features/game/controller.js");
    controller.catch((error) => {
      console.error("BlueKing could not initialize:", error);
    });
  }, []);
  return null;
}

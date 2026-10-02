import { OverlayProvider } from "../app/FloatingLayer";
import React from "react";
import { createRoot } from "react-dom/client";
import { FriendsApp } from "../app/FriendsApp";

createRoot(document.getElementById("root")!).render(<OverlayProvider><FriendsApp surface="side-panel" /></OverlayProvider>);

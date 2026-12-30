"use client";
import { Component, type ReactNode } from "react";

/**
 * Around the 3D room: if its code can't be fetched or it throws, only it goes, and the slot is told
 * to put the flat machine up (the same event a lost graphics context sends).
 */
export class StageFallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    window.dispatchEvent(new Event("simp:stage-lost"));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

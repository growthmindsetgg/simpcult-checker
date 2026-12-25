"use client";
import { Component, type ReactNode } from "react";

type Props = { game: string; children: ReactNode };
type State = { game: string; failed: boolean };

/**
 * Around the 3D stage, and around its bars: when their code can't be fetched (a lost connection, a
 * new version just out) or the graphics card gives up, only they go. The flat view under them
 * carries on with the show and the page keeps working. Another game on the stage tries again.
 */
export class StageGuard extends Component<Props, State> {
  state: State = { game: this.props.game, failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: Props, state: State) {
    return props.game === state.game ? null : { game: props.game, failed: false };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

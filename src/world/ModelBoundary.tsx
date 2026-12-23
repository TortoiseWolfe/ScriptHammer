'use client';
// One model file that will not load must cost that model, not the page: a
// rejected useGLTF throws during render, and with nothing to catch it React
// unmounts the whole scene.
//
// It draws nothing in the model's place. The DOM ErrorBoundary cannot be used
// here: its fallback is HTML, which the 3D renderer cannot draw.
import { Component, type ReactNode } from 'react';

export default class ModelBoundary extends Component<
  { name: string; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.warn(`Model "${this.props.name}" did not load`, error);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

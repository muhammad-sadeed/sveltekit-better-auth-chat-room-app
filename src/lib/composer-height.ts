/** Publishes the message box's height as `--composer-h`: toasts sit above it (layout.css). */
export function composerHeight(node: HTMLElement) {
	const root = document.documentElement.style;
	const observer = new ResizeObserver(() =>
		root.setProperty('--composer-h', `${node.offsetHeight}px`)
	);
	observer.observe(node);
	return () => {
		observer.disconnect();
		root.removeProperty('--composer-h');
	};
}

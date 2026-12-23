/**
 * Press and hold on touch screens (`hover: none`; mouse users have the hover buttons). Cancelled by
 * moving, or by the browser taking the touch to scroll (`pointercancel`); not by the list scrolling
 * itself for a new message. The browser's own long-press menu doesn't open, and the release doesn't
 * click whatever was held (an image or link) or take focus from the composer.
 */
export function longpress(onpress: (node: HTMLElement) => void) {
	return (node: HTMLElement) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let fired = false;
		let x = 0;
		let y = 0;
		const cancel = () => {
			clearTimeout(timer);
			timer = undefined;
		};
		const fire = () => {
			cancel();
			fired = true;
			navigator.vibrate?.(10);
			onpress(node);
		};
		const down = (e: PointerEvent) => {
			cancel();
			if (!e.isPrimary) return; // a second finger must not re-arm the first one's click
			fired = false;
			if (e.button !== 0 || !matchMedia('(hover: none)').matches) return;
			x = e.clientX;
			y = e.clientY;
			timer = setTimeout(fire, 450);
		};
		const move = (e: PointerEvent) => {
			if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel();
		};
		const menu = (e: Event) => {
			if (!timer && !fired) return;
			e.preventDefault();
			if (timer) fire(); // the system's long-press delay is shorter than ours
		};
		const mousedown = (e: Event) => fired && e.preventDefault();
		const click = (e: Event) => {
			if (!fired) return;
			fired = false;
			e.preventDefault();
			e.stopPropagation();
		};
		const listeners = {
			pointerdown: down,
			pointermove: move,
			pointerup: cancel,
			pointercancel: cancel,
			contextmenu: menu,
			mousedown
		};
		for (const [type, fn] of Object.entries(listeners))
			node.addEventListener(type, fn as EventListener);
		node.addEventListener('click', click, true);
		return () => {
			cancel();
			for (const [type, fn] of Object.entries(listeners))
				node.removeEventListener(type, fn as EventListener);
			node.removeEventListener('click', click, true);
		};
	};
}

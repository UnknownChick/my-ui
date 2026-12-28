const instancesByClass = new WeakMap();

function instancesFor(componentClass) {
	let instances = instancesByClass.get(componentClass);
	if (!instances) {
		instances = new WeakMap();
		instancesByClass.set(componentClass, instances);
	}
	return instances;
}

/**
 * Component Base Class
 *
 * Abstract base for all My UI interactive components.
 * Handles element selection, option merging, event management, state tracking, and lifecycle hooks.
 *
 * @example
 * class MyComponent extends Component {
 *   static defaults = { animation: 'fade' };
 *   init() { this.on('click', this.el, () => this.toggle()); }
 *   destroy() { this.off(); }
 * }
 */
export default class Component {
	/** Override in subclasses to provide default options */
	static defaults = {};

	/** Whether the user has requested reduced motion. Safe outside a browser. */
	static prefersReducedMotion() {
		return Boolean(
			globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
		);
	}

	/**
	 * Escape a value for safe interpolation into an attribute selector.
	 * Falls back to manual escaping when CSS.escape is unavailable.
	 */
	static escapeAttr(value) {
		const string = String(value);
		if (globalThis.CSS?.escape) return globalThis.CSS.escape(string);
		return string.replace(/["\\]/g, "\\$&");
	}

	/** Keep a separate element-to-instance map for each component class. */
	static get _instances() {
		// biome-ignore lint/complexity/noThisInStatic: the constructor identifies the instance store.
		return instancesFor(this);
	}

	/**
	 * @param {string|Element} selector - CSS selector or DOM element
	 * @param {Object} options - Instance options (merged with defaults)
	 */
	constructor(selector, options = {}) {
		this._listeners = [];
		this._state = {};
		this._destroyed = false;

		this.el =
			typeof selector === "string"
				? document.querySelector(selector)
				: selector;

		if (!this.el) {
			console.warn(`[${this.constructor.name}] Element not found:`, selector);
			return;
		}
		if (this.constructor.getInstance(this.el)) {
			throw new Error(
				`[${this.constructor.name}] An instance already exists for this element; use getOrCreate() or destroy it first.`,
			);
		}

		this.options = {
			...this.constructor.defaults,
			...this._parseDataAttrs(),
			...options,
		};

		// Store instance on element
		this.constructor._instances.set(this.el, this);

		try {
			this.init();
		} catch (error) {
			// Roll back a failed construction so no half-initialized
			// instance or listener is left behind.
			this.off();
			this.constructor._instances.delete(this.el);
			this._destroyed = true;
			throw error;
		}
	}

	// ── Lifecycle ────────────────────────────────────────

	/** Override in subclasses to set up the component */
	init() {}

	/** Override in subclasses to tear down the component */
	destroy() {
		if (this._destroyed) return;
		this._destroyed = true;
		this.off();
		if (this.el) this.constructor._instances.delete(this.el);
	}

	// ── DOM Helpers ──────────────────────────────────────

	/** Query a single element within this component */
	$(selector) {
		return this.el.querySelector(selector);
	}

	/** Query all elements within this component */
	$$(selector) {
		return Array.from(this.el.querySelectorAll(selector));
	}

	/** Add a CSS class to the root element */
	addClass(cls) {
		this.el.classList.add(cls);
	}

	/** Remove a CSS class from the root element */
	removeClass(cls) {
		this.el.classList.remove(cls);
	}

	/** Toggle a CSS class on the root element */
	toggleClass(cls, force) {
		this.el.classList.toggle(cls, force);
	}

	// ── Event Management ─────────────────────────────────

	/**
	 * Attach an event listener and track it for cleanup.
	 * @param {string} event - Event name
	 * @param {EventTarget|string} target - Event target or CSS selector (scoped to this.el)
	 * @param {Function} handler - Event handler
	 * @param {Object} [opts] - addEventListener options
	 */
	on(event, target, handler, opts) {
		let el;
		if (typeof target === "string") {
			el = this.el.querySelector(target);
		} else if (typeof target === "function") {
			// on(event, handler[, options]) shorthand — attach to this.el
			opts = handler;
			handler = target;
			el = this.el;
		} else {
			el = target;
		}

		if (!el) return;

		el.addEventListener(event, handler, opts);
		this._listeners.push({ event, el, handler, opts });
	}

	/**
	 * Remove tracked event listeners.
	 * Call with no args to remove all, or pass event/target to filter.
	 */
	off(event, target) {
		// Resolve selector strings like on() does so that
		// off(event, selector) matches the listeners it attached.
		if (typeof target === "string") {
			target = this.el?.querySelector?.(target) ?? null;
			if (!target) return;
		}
		this._listeners = this._listeners.filter((l) => {
			const matchEvent = !event || l.event === event;
			const matchTarget = !target || l.el === target;

			if (matchEvent && matchTarget) {
				l.el.removeEventListener(l.event, l.handler, l.opts);
				return false;
			}
			return true;
		});
	}

	/**
	 * Dispatch a custom event on the root element.
	 * @param {string} name - Event name (prefixed with component name)
	 * @param {*} detail - Event detail data
	 */
	emit(name, detail = null) {
		this.el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
	}

	// ── State Management ─────────────────────────────────

	/**
	 * Update internal state and call onStateChange if defined.
	 * @param {Object} newState - Partial state to merge
	 */
	setState(newState) {
		const prev = { ...this._state };
		Object.assign(this._state, newState);
		if (typeof this.onStateChange === "function") {
			this.onStateChange(this._state, prev);
		}
	}

	/** Get current state */
	get state() {
		return { ...this._state };
	}

	// ── Data Attribute Parsing ───────────────────────────

	/**
	 * Parse data-* attributes from the element into an options object.
	 * Converts data-option-name="value" → { optionName: value }
	 */
	_parseDataAttrs() {
		if (!this.el) return {};

		const data = {};
		const prefix = this.constructor.name.toLowerCase();

		for (const [key, value] of Object.entries(this.el.dataset || {})) {
			// Only parse attributes matching the component prefix
			if (key.startsWith(prefix)) {
				const optionKey = key.slice(prefix.length);
				const camelKey = optionKey.charAt(0).toLowerCase() + optionKey.slice(1);
				data[camelKey] = this._castValue(value);
			}
		}

		return data;
	}

	/**
	 * Cast string values to appropriate types
	 */
	_castValue(value) {
		if (value === "true") return true;
		if (value === "false") return false;
		if (value === "null") return null;
		if (value !== "" && !Number.isNaN(Number(value))) return Number(value);
		return value;
	}

	// ── Static Helpers ───────────────────────────────────

	/**
	 * Get the component instance attached to a given element.
	 * @param {Element} el
	 * @returns {Component|undefined}
	 */
	static getInstance(el) {
		// biome-ignore lint/complexity/noThisInStatic: polymorphic — subclasses have their own _instances WeakMap
		return this._instances.get(el);
	}

	/** Return the element's existing instance, or create one. */
	static getOrCreate(element, options = {}) {
		// biome-ignore lint/complexity/noThisInStatic: polymorphic class factory
		return this.getInstance(element) ?? new this(element, options);
	}

	/**
	 * Auto-initialize components for all elements matching a selector.
	 * @param {string} selector - CSS selector
	 * @param {Object} options - Options passed to each instance
	 * @returns {Component[]} Array of created instances
	 */
	static autoInit(selector, options = {}, root = document) {
		const elements = [
			...(root.matches?.(selector) ? [root] : []),
			...root.querySelectorAll(selector),
		];
		return elements.map((el) => {
			// biome-ignore lint/complexity/noThisInStatic: polymorphic class factory
			return this.getOrCreate(el, options);
		});
	}
}

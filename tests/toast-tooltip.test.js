import { afterEach, describe, expect, it, vi } from "vitest";
import Toast from "../src/js/components/toast.js";
import Tooltip from "../src/js/components/tooltip.js";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	document.body.innerHTML = "";
});

describe("Toast", () => {
	it("shows plain-text content in a live region and auto-dismisses", () => {
		vi.useFakeTimers();
		document.body.innerHTML = `<button data-toast-trigger>Notify</button>`;
		const trigger = document.querySelector("[data-toast-trigger]");
		const toast = new Toast(trigger, {
			title: "Done",
			message: "<img src=x onerror=alert(1)>",
			duration: 1000,
			transitionDuration: 300,
		});

		trigger.click();

		const el = document.body.querySelector(".toast");
		expect(el).not.toBeNull();
		expect(el.getAttribute("role")).toBe("alert");
		expect(el.getAttribute("aria-live")).toBe("assertive");
		expect(el.classList.contains("toast--active")).toBe(true);
		const message = el.querySelector(".toast__content div");
		expect(message.textContent).toBe("<img src=x onerror=alert(1)>");
		expect(message.children.length).toBe(0);

		vi.advanceTimersByTime(1000);
		expect(el.classList.contains("toast--active")).toBe(false);
		vi.advanceTimersByTime(400);
		expect(document.body.contains(el)).toBe(false);
		toast.destroy();
	});

	it("closes active toasts on destroy", () => {
		vi.useFakeTimers();
		document.body.innerHTML = `<button data-toast-trigger>Notify</button>`;
		const trigger = document.querySelector("[data-toast-trigger]");
		const toast = new Toast(trigger, { message: "Hello", duration: 60000 });
		trigger.click();
		const el = document.body.querySelector(".toast");
		expect(el).not.toBeNull();
		toast.destroy();
		vi.advanceTimersByTime(1000);
		expect(document.body.contains(el)).toBe(false);
	});
});

describe("Tooltip", () => {
	it("shows on focus, links aria-describedby, and cleans up on destroy", () => {
		document.body.innerHTML = `<button id="help">?</button>`;
		const trigger = document.querySelector("#help");
		const tooltip = new Tooltip(trigger, { message: "Aide" });

		trigger.dispatchEvent(new Event("focus"));
		const el = document.body.querySelector(".tooltip");
		expect(el).not.toBeNull();
		expect(el.getAttribute("role")).toBe("tooltip");
		expect(el.textContent).toBe("Aide");
		expect(trigger.getAttribute("aria-describedby")).toContain(el.id);

		tooltip.destroy();
		expect(document.body.querySelector(".tooltip")).toBeNull();
		expect(trigger.hasAttribute("aria-describedby")).toBe(false);
	});

	it("preserves a pre-existing aria-describedby token", () => {
		document.body.innerHTML = `<button id="help" aria-describedby="desc">?</button>`;
		const trigger = document.querySelector("#help");
		const tooltip = new Tooltip(trigger, { message: "Aide" });

		trigger.dispatchEvent(new Event("focus"));
		expect(trigger.getAttribute("aria-describedby")).toContain("desc");
		trigger.dispatchEvent(new Event("blur"));
		expect(trigger.getAttribute("aria-describedby")).toBe("desc");
		expect(document.body.querySelector(".tooltip")).toBeNull();
		tooltip.destroy();
	});

	it("falls back to top with a warning on invalid position", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		document.body.innerHTML = `<button id="help">?</button>`;
		const trigger = document.querySelector("#help");
		const tooltip = new Tooltip(trigger, {
			message: "Aide",
			position: "diagonal",
		});
		expect(warn).toHaveBeenCalled();
		trigger.dispatchEvent(new Event("focus"));
		const el = document.body.querySelector(".tooltip");
		expect(el.classList.contains("tooltip--top")).toBe(true);
		tooltip.destroy();
	});
});

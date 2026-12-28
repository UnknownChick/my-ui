import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as sass from "sass";
import { build } from "vite";
import { test, vi } from "vitest";
import Component from "../src/js/Component.js";

class Probe extends Component {}

class FakeElement {
	constructor(dataset = {}) {
		this.dataset = dataset;
		this.listeners = new Map();
	}
	addEventListener(type, listener) {
		const listeners = this.listeners.get(type) ?? new Set();
		listeners.add(listener);
		this.listeners.set(type, listeners);
	}
	removeEventListener(type, listener) {
		this.listeners.get(type)?.delete(listener);
	}
}

test("components have explicit construction and getOrCreate semantics", () => {
	const element = new FakeElement({ probeEnabled: "false", probeCount: "3" });
	const probe = new Probe(element, { count: 4 });
	assert.equal(probe.options.enabled, false);
	assert.equal(probe.options.count, 4);
	assert.equal(Probe.getInstance(element), probe);
	assert.equal(Probe.getOrCreate(element), probe);
	assert.throws(() => new Probe(element), /instance already exists/);
	probe.destroy();
	assert.equal(Probe.getInstance(element), undefined);
	assert.doesNotThrow(() => new Probe(element).destroy());
});

test("a failing init leaves no instance or listener behind", () => {
	class Failing extends Component {
		init() {
			this.on("click", () => {});
			throw new Error("boom");
		}
	}
	const element = new FakeElement();
	assert.throws(() => new Failing(element), /boom/);
	assert.equal(Failing.getInstance(element), undefined);
	assert.equal(element.listeners.get("click")?.size ?? 0, 0);
});

test("destroy is safe when the element was not found", () => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	const probe = new Probe(".missing-element");
	assert.doesNotThrow(() => probe.destroy());
});

test("different component classes keep independent instances on the same element", () => {
	class First extends Component {}
	class Second extends Component {}
	const element = new FakeElement();
	const first = First.getOrCreate(element);

	assert.equal(Second.getInstance(element), undefined);
	const second = Second.getOrCreate(element);
	assert.notEqual(first, second);
	assert.equal(First.getInstance(element), first);
	assert.equal(Second.getInstance(element), second);

	first.destroy();
	assert.equal(First.getInstance(element), undefined);
	assert.equal(Second.getInstance(element), second);
	second.destroy();
});

test("bundlers preserve the side effects of the auto entry", async () => {
	const consumer = await mkdtemp(path.join(os.tmpdir(), "myui-auto-consumer-"));
	try {
		const modules = path.join(consumer, "node_modules");
		await mkdir(modules);
		await symlink(process.cwd(), path.join(modules, "myui"), "dir");
		const entry = path.join(consumer, "entry.js");
		await writeFile(entry, 'import "myui/auto";');
		const result = await build({
			root: consumer,
			configFile: false,
			logLevel: "silent",
			build: { write: false, minify: false, rolldownOptions: { input: entry } },
		});
		const output = result.output.find((item) => item.type === "chunk");
		assert.match(output.code, /DOMContentLoaded/);
		assert.match(output.code, /dropdown/);
	} finally {
		await rm(consumer, { recursive: true, force: true });
	}
});

test("reduced-motion detection is safe without browser APIs", () => {
	assert.equal(Component.prefersReducedMotion(), false);
	globalThis.matchMedia = () => ({ matches: true });
	assert.equal(Component.prefersReducedMotion(), true);
	delete globalThis.matchMedia;
});

test("pagination source does not require the CSS :has selector", async () => {
	const source = await readFile(
		path.join(process.cwd(), "src/js/components/pagination.js"),
		"utf8",
	);
	assert.doesNotMatch(source, /:has\(/);
});

test("autoInit includes a matching root and reuses an existing instance", () => {
	const child = new FakeElement();
	const root = new FakeElement();
	root.matches = (selector) => selector === ".probe";
	root.querySelectorAll = () => [child];
	const instances = Probe.autoInit(".probe", {}, root);
	assert.equal(instances.length, 2);
	assert.equal(instances[0], Probe.getInstance(root));
	assert.equal(instances[1], Probe.getInstance(child));
	assert.equal(Probe.autoInit(".probe", {}, root)[0], instances[0]);
	for (const instance of instances) instance.destroy();
});

test("package self-reference exposes the supported JavaScript API", async () => {
	const api = await import("myui");
	assert.equal(typeof api.initMyUI, "function");
	assert.equal(typeof api.Dropdown.getOrCreate, "function");
	assert.equal(typeof api.initIcons, "function");
});

test("published JavaScript API and Sass package import resolve for consumers", async () => {
	const metadata = JSON.parse(
		await readFile(path.join(process.cwd(), "package.json"), "utf8"),
	);
	assert.equal(metadata.exports["."].import, "./src/js/index.js");
	assert.equal(metadata.exports["."].sass, "./src/scss/index.scss");
	assert.equal(metadata.exports["./scss/full"], "./src/scss/full.scss");
	assert.equal(
		metadata.exports["./scss/vendor"],
		"./src/scss/vendor/_index.scss",
	);
	const consumer = await mkdtemp(path.join(os.tmpdir(), "myui-consumer-"));
	try {
		const modules = path.join(consumer, "node_modules");
		await mkdir(modules);
		await symlink(process.cwd(), path.join(modules, "myui"), "dir");
		const jsApi = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"-e",
				"import { Dropdown, initMyUI } from 'myui'; console.log(typeof Dropdown.getOrCreate, typeof initMyUI)",
			],
			{ cwd: consumer, encoding: "utf8" },
		);
		assert.match(jsApi, /function function/);
		const componentApi = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"-e",
				"import Dropdown from 'myui/components/dropdown'; console.log(typeof Dropdown.getOrCreate)",
			],
			{ cwd: consumer, encoding: "utf8" },
		);
		assert.match(componentApi, /function/);
		const css = sass.compileString('@use "pkg:myui";', {
			url: pathToFileURL(path.join(consumer, "consumer.scss")),
			importers: [new sass.NodePackageImporter(consumer)],
		}).css;
		assert.match(css, /--color-primary:/);
		const fullCss = sass.compileString(
			'@use "pkg:myui/scss/full" with ($color-primary: #5b4ce2);',
			{
				url: pathToFileURL(path.join(consumer, "full.scss")),
				importers: [new sass.NodePackageImporter(consumer)],
				loadPaths: [path.join(process.cwd(), "node_modules")],
				quietDeps: true,
			},
		).css;
		assert.match(fullCss, /\.row\s*\{/);
		assert.match(fullCss, /\.select2-container\s*\{/);
		assert.match(fullCss, /--color-primary:\s*#5b4ce2;/);
		const advancedCss = sass.compileString(
			'@use "pkg:myui/scss/utilities/position"; @use "pkg:myui/scss/utilities/opacity";',
			{
				url: pathToFileURL(path.join(consumer, "advanced.scss")),
				importers: [new sass.NodePackageImporter(consumer)],
			},
		).css;
		assert.match(advancedCss, /\.relative\s*\{/);
		assert.match(advancedCss, /\.opacity-50\s*\{/);
	} finally {
		await rm(consumer, { recursive: true, force: true });
	}
});

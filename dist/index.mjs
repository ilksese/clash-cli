#!/usr/bin/env node
import { Command } from "commander";
import fs from "node:fs";
import { execSync, spawn } from "node:child_process";
import * as yaml from "js-yaml";
import os from "node:os";
import path from "node:path";
//#region src/lib/paths.ts
const CLASH_DIR = process.env.CLASH_CLI_HOME || path.join(os.homedir(), ".config", "ryucode", "clash-cli");
const paths = {
	base: CLASH_DIR,
	configsFile: path.join(CLASH_DIR, "configs.json"),
	configsDir: path.join(CLASH_DIR, "configs"),
	pidFile: path.join(CLASH_DIR, "pid"),
	currentFile: path.join(CLASH_DIR, "current.json")
};
function ensureDir(dir) {
	if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function ensureBaseDirs() {
	ensureDir(paths.base);
	ensureDir(paths.configsDir);
}
//#endregion
//#region src/lib/mihomo.ts
function checkMihomo() {
	try {
		execSync("command -v mihomo", { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}
function startMihomo(configPath) {
	ensureBaseDirs();
	stopMihomoIfRunning();
	const child = spawn("mihomo", [
		"-d",
		paths.configsDir,
		"-f",
		configPath
	], {
		detached: true,
		stdio: "ignore"
	});
	child.unref();
	const pid = child.pid;
	fs.writeFileSync(paths.pidFile, String(pid), "utf-8");
	return pid;
}
function stopMihomo() {
	const pid = getPid();
	if (pid === null) return false;
	try {
		process.kill(pid, "SIGTERM");
	} catch {}
	const start = Date.now();
	while (Date.now() - start < 3e3) try {
		process.kill(pid, 0);
	} catch {
		break;
	}
	try {
		process.kill(pid, "SIGKILL");
	} catch {}
	if (fs.existsSync(paths.pidFile)) fs.unlinkSync(paths.pidFile);
	return true;
}
function isRunning() {
	const pid = getPid();
	if (pid === null) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}
function getPid() {
	if (!fs.existsSync(paths.pidFile)) return null;
	try {
		const raw = fs.readFileSync(paths.pidFile, "utf-8").trim();
		return parseInt(raw, 10);
	} catch {
		return null;
	}
}
function stopMihomoIfRunning() {
	if (isRunning()) stopMihomo();
}
async function apiCall(method, apiPath, port, body) {
	const url = `http://127.0.0.1:${port}${apiPath}`;
	const options = {
		method,
		headers: { "Content-Type": "application/json" }
	};
	if (body !== void 0) options.body = JSON.stringify(body);
	const response = await fetch(url, options);
	if (!response.ok) throw new Error(`Mihomo API error: ${response.status} ${response.statusText}`);
	return response.json();
}
async function getProxies(port) {
	return apiCall("GET", "/proxies", port ?? await detectRunningPort());
}
async function switchProxy(group, proxy, port) {
	const apiPort = port ?? await detectRunningPort();
	await apiCall("PUT", `/proxies/${encodeURIComponent(group)}`, apiPort, { name: proxy });
}
async function detectRunningPort() {
	return 9090;
}
//#endregion
//#region src/lib/config-store.ts
function readConfigs() {
	ensureBaseDirs();
	if (!fs.existsSync(paths.configsFile)) return [];
	try {
		const raw = fs.readFileSync(paths.configsFile, "utf-8");
		return JSON.parse(raw);
	} catch {
		return [];
	}
}
function writeConfigs(configs) {
	ensureBaseDirs();
	fs.writeFileSync(paths.configsFile, JSON.stringify(configs, null, 2), "utf-8");
}
function extractNameFromUrl(url) {
	try {
		const parsed = new URL(url);
		const basename = path.basename(parsed.pathname) || "config";
		const ext = path.extname(basename);
		return (ext ? basename.slice(0, -ext.length) : basename) || "config";
	} catch {
		return "config";
	}
}
function isYamlValid(content) {
	try {
		const parsed = yaml.load(content);
		return parsed !== null && typeof parsed === "object";
	} catch {
		return false;
	}
}
function listConfigs() {
	return readConfigs();
}
async function addConfig(url) {
	ensureBaseDirs();
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Failed to download config: HTTP ${response.status} ${response.statusText}`);
	const content = await response.text();
	if (!isYamlValid(content)) throw new Error("Downloaded content is not valid YAML");
	const configs = readConfigs();
	const id = configs.reduce((max, c) => Math.max(max, c.id), 0) + 1;
	const name = extractNameFromUrl(url);
	const fileName = `${name}.yaml`;
	const existingNames = new Set(configs.map((c) => c.fileName));
	let finalFileName = fileName;
	let counter = 1;
	while (existingNames.has(finalFileName)) {
		finalFileName = `${name}-${counter}.yaml`;
		counter++;
	}
	const destPath = path.join(paths.configsDir, finalFileName);
	fs.writeFileSync(destPath, content, "utf-8");
	const entry = {
		id,
		name,
		url,
		fileName: finalFileName,
		createdAt: (/* @__PURE__ */ new Date()).toISOString()
	};
	configs.push(entry);
	writeConfigs(configs);
	return entry;
}
function deleteConfig(id) {
	const configs = readConfigs();
	const idx = configs.findIndex((c) => c.id === id);
	if (idx === -1) return null;
	const removed = configs.splice(idx, 1)[0];
	writeConfigs(configs);
	const filePath = path.join(paths.configsDir, removed.fileName);
	if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
	const current = getCurrentConfig();
	if (current && current.configId === id) clearCurrentConfig();
	return removed;
}
function getConfig(idOrName) {
	const configs = readConfigs();
	if (typeof idOrName === "number") return configs.find((c) => c.id === idOrName);
	const lower = idOrName.toLowerCase();
	return configs.find((c) => c.name.toLowerCase() === lower || c.fileName.toLowerCase() === lower || c.fileName.toLowerCase() === `${lower}.yaml`);
}
function getCurrentConfig() {
	ensureBaseDirs();
	if (!fs.existsSync(paths.currentFile)) return null;
	try {
		const raw = fs.readFileSync(paths.currentFile, "utf-8");
		return JSON.parse(raw);
	} catch {
		return null;
	}
}
function setCurrentConfig(configId, configName) {
	ensureBaseDirs();
	fs.writeFileSync(paths.currentFile, JSON.stringify({
		configId,
		configName
	}, null, 2), "utf-8");
}
function clearCurrentConfig() {
	if (fs.existsSync(paths.currentFile)) fs.unlinkSync(paths.currentFile);
}
function getConfigFilePath(fileName) {
	return path.join(paths.configsDir, fileName);
}
//#endregion
//#region src/commands/config.ts
const configCmd = new Command("config").description("Manage clash subscription configs");
configCmd.command("list").description("List all configs").action(() => {
	const configs = listConfigs();
	if (configs.length === 0) {
		console.log("No configs found. Use \"clash-cli config add <url>\" to add one.");
		return;
	}
	console.log("ID  Name          URL                          FileName");
	console.log("─".repeat(70));
	for (const c of configs) console.log(`${String(c.id).padEnd(4)}${c.name.padEnd(14)}${c.url.padEnd(30)}${c.fileName}`);
});
configCmd.command("add <url>").description("Add a new subscription config from URL").action(async (url) => {
	try {
		const entry = await addConfig(url);
		console.log(`✅ Config added:`);
		console.log(`   ID:       ${entry.id}`);
		console.log(`   Name:     ${entry.name}`);
		console.log(`   FileName: ${entry.fileName}`);
		console.log(`   URL:      ${entry.url}`);
	} catch (err) {
		console.error(`❌ Failed to add config: ${err instanceof Error ? err.message : err}`);
		process.exit(1);
	}
});
configCmd.command("delete <id>").description("Delete a config by ID").action((id) => {
	const numId = parseInt(id, 10);
	if (isNaN(numId)) {
		console.error("❌ Invalid config ID. Must be a number.");
		process.exit(1);
	}
	const removed = deleteConfig(numId);
	if (!removed) {
		console.error(`❌ Config with ID ${numId} not found.`);
		process.exit(1);
	}
	console.log(`✅ Deleted config: ${removed.name} (${removed.fileName})`);
});
configCmd.command("use <nameOrId>").description("Switch to a config by name or ID").action(async (nameOrId) => {
	const numId = parseInt(nameOrId, 10);
	const config = getConfig(isNaN(numId) ? nameOrId : numId);
	if (!config) {
		console.error(`❌ Config "${nameOrId}" not found.`);
		process.exit(1);
	}
	setCurrentConfig(config.id, config.name);
	console.log(`✅ Switched to config: ${config.name} (ID: ${config.id})`);
	if (isRunning()) {
		const configPath = getConfigFilePath(config.fileName);
		stopMihomo();
		const pid = startMihomo(configPath);
		console.log(`🔄 Restarted proxy with new config (PID: ${pid})`);
	}
});
//#endregion
//#region src/commands/proxy.ts
const proxyCmd = new Command("proxy").description("Manage mihomo proxy process");
proxyCmd.command("start [nameOrId]").description("Start the mihomo proxy with a config (or the last-used one)").action(async (nameOrId) => {
	let config;
	if (nameOrId) {
		const numId = parseInt(nameOrId, 10);
		config = getConfig(isNaN(numId) ? nameOrId : numId);
		if (!config) {
			console.error(`❌ Config "${nameOrId}" not found.`);
			process.exit(1);
		}
		setCurrentConfig(config.id, config.name);
	} else {
		const current = getCurrentConfig();
		if (!current) {
			console.error("❌ No previous config found. Specify a config name or ID, or use \"clash-cli config use <name>\" first.");
			process.exit(1);
		}
		config = getConfig(current.configId);
		if (!config) {
			console.error("❌ Previously used config no longer exists. Please use \"clash-cli config use <name>\".");
			process.exit(1);
		}
	}
	if (isRunning()) {
		console.log("⚠️  Proxy is already running. Stopping first...");
		stopMihomo();
	}
	const configPath = getConfigFilePath(config.fileName);
	const pid = startMihomo(configPath);
	console.log(`✅ Proxy started with config: ${config.name}`);
	console.log(`   PID: ${pid}`);
	console.log(`   Config: ${configPath}`);
});
proxyCmd.command("stop").description("Stop the mihomo proxy process").action(() => {
	if (!isRunning()) {
		console.log("⚠️  Proxy is not running.");
		return;
	}
	if (stopMihomo()) console.log("✅ Proxy stopped.");
	else console.log("⚠️  Unable to stop proxy. It may have already exited.");
});
//#endregion
//#region src/commands/switch.ts
async function getSelectorProxies() {
	const data = await getProxies();
	const entries = [];
	for (const [name, info] of Object.entries(data.proxies)) if (info.type === "Selector" && info.all && info.all.length > 0) for (const proxy of info.all) entries.push({
		group: name,
		proxy,
		current: info.now
	});
	return entries;
}
function launchFzf(entries) {
	const lines = entries.map((e) => {
		return `${e.proxy === e.current ? "★ " : "  "}${e.group} → ${e.proxy}`;
	});
	const uniqueLines = [...new Set(lines)];
	try {
		return execSync("fzf --height=40% --layout=reverse --prompt=\"Select proxy > \"", {
			input: uniqueLines.join("\n"),
			stdio: [
				"pipe",
				"pipe",
				"ignore"
			],
			encoding: "utf-8"
		}).trim();
	} catch {
		return null;
	}
}
function parseSelection(selected) {
	const parts = selected.replace(/^[ ★]+/, "").split(" → ");
	if (parts.length === 2) return {
		group: parts[0].trim(),
		proxy: parts[1].trim()
	};
	return null;
}
async function runSwitch() {
	try {
		execSync("command -v fzf", { stdio: "ignore" });
	} catch {
		console.error("❌ fzf is required for the switch command but was not found.");
		console.error("   Install fzf: https://github.com/junegunn/fzf");
		process.exit(1);
	}
	console.log("Fetching proxy nodes...");
	const entries = await getSelectorProxies();
	if (entries.length === 0) {
		console.log("No selector proxies found in the current config.");
		return;
	}
	const selected = launchFzf(entries);
	if (!selected) {
		console.log("No proxy selected.");
		return;
	}
	const parsed = parseSelection(selected);
	if (!parsed) {
		console.error("❌ Failed to parse selection.");
		return;
	}
	console.log(`Switching [${parsed.group}] → ${parsed.proxy} ...`);
	await switchProxy(parsed.group, parsed.proxy);
	console.log(`✅ Switched to: ${parsed.proxy}`);
}
//#endregion
//#region src/index.ts
const program = new Command();
program.name("clash-cli").description("Manage clash subscriptions and mihomo proxy").version("1.0.0");
program.hook("preAction", () => {
	if (!checkMihomo()) {
		console.error("❌ mihomo is not installed or not found in PATH.");
		console.error("   Please install mihomo first: https://github.com/MetaCubeX/mihomo");
		process.exit(1);
	}
});
program.addCommand(configCmd);
program.addCommand(proxyCmd);
program.command("switch").description("Select and switch to a proxy node using fzf (requires fzf installed)").action(() => {
	runSwitch().catch((err) => {
		console.error(`❌ Error: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	});
});
program.parse();
//#endregion
export {};

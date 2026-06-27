#!/usr/bin/env node
import { Command } from "commander";
import fs from "node:fs";
import path from "node:path";
import { execSync, spawn } from "node:child_process";
import { connect } from "node:net";
import * as yaml from "js-yaml";
import os from "node:os";
import readline from "node:readline";
//#region src/lib/paths.ts
const CLASH_DIR = process.env.CLASH_CLI_HOME || path.join(os.homedir(), ".config", "ryucode", "clash-cli");
const paths = {
	base: CLASH_DIR,
	configsFile: path.join(CLASH_DIR, "configs.json"),
	configsDir: path.join(CLASH_DIR, "configs"),
	pidFile: path.join(CLASH_DIR, "pid"),
	currentFile: path.join(CLASH_DIR, "current.json"),
	testDomainsFile: path.join(CLASH_DIR, "test-domains.json")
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
async function startMihomo(configPath, timeout = 2e3) {
	ensureBaseDirs();
	stopMihomoIfRunning();
	const missingGeo = ["geoip.metadb", "geosite.dat"].filter((f) => !fs.existsSync(path.join(paths.configsDir, f)));
	if (missingGeo.length > 0) console.warn(`⚠️  Missing GeoIP files: ${missingGeo.join(", ")}. Run "clash-cli env init" if mihomo fails.`);
	const logFile = path.join(paths.base, "mihomo.log");
	const logFd = fs.openSync(logFile, "w");
	const child = spawn("mihomo", [
		"-d",
		paths.configsDir,
		"-f",
		configPath
	], {
		detached: true,
		stdio: [
			"ignore",
			logFd,
			logFd
		]
	});
	fs.closeSync(logFd);
	const pid = child.pid;
	const exited = new Promise((resolve) => {
		child.on("close", (code) => {
			let mihomoLog = "";
			try {
				mihomoLog = fs.readFileSync(logFile, "utf-8").trim();
			} catch {}
			resolve({
				code,
				log: mihomoLog
			});
		});
	});
	const quickCheck = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve("timeout"), timeout))]);
	if (quickCheck !== "timeout") {
		const lines = quickCheck.log.split("\n").filter((l) => l.trim());
		const msg = (lines.length > 0 ? lines[lines.length - 1] : "") || `mihomo exited with code ${quickCheck.code}`;
		throw new Error(msg);
	}
	const apiPort = getApiPort(configPath);
	const pollTimeout = 5e3;
	let apiReady = false;
	const pollStart = Date.now();
	while (Date.now() - pollStart < pollTimeout) {
		try {
			if ((await fetch(`http://127.0.0.1:${apiPort}/version`, {
				method: "GET",
				signal: AbortSignal.timeout(500)
			})).ok) {
				apiReady = true;
				break;
			}
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	if (!apiReady) {
		cleanupChild(child);
		let mihomoLog = "";
		try {
			mihomoLog = fs.readFileSync(logFile, "utf-8").trim();
		} catch {}
		const msg = mihomoLog ? `mihomo API not ready within ${pollTimeout}ms. log: ${mihomoLog}` : `mihomo API not ready within ${pollTimeout}ms on port ${apiPort}. Check config.`;
		throw new Error(msg);
	}
	child.unref();
	fs.writeFileSync(paths.pidFile, String(pid), "utf-8");
	return pid;
}
function isMihomoProcess(pid) {
	if (process.platform !== "linux") return true;
	try {
		return fs.readFileSync(`/proc/${pid}/cmdline`, "utf-8").split("\0").some((arg) => {
			return (arg.split("/").pop() || arg) === "mihomo";
		});
	} catch {
		return false;
	}
}
function stopMihomo() {
	const pid = getPid();
	if (pid === null) return false;
	if (!isMihomoProcess(pid)) {
		if (fs.existsSync(paths.pidFile)) fs.unlinkSync(paths.pidFile);
		return false;
	}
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
function cleanupChild(child) {
	try {
		child.kill("SIGTERM");
	} catch {
		return;
	}
	const start = Date.now();
	while (Date.now() - start < 2e3) try {
		process.kill(child.pid, 0);
	} catch {
		return;
	}
	try {
		child.kill("SIGKILL");
	} catch {}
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
function getApiPort(configPath) {
	try {
		const content = fs.readFileSync(configPath, "utf-8");
		const parsed = yaml.load(content);
		if (parsed && typeof parsed["external-controller"] === "string") {
			const portMatch = parsed["external-controller"].match(/:(\d+)$/);
			if (portMatch) return parseInt(portMatch[1], 10);
		}
	} catch {}
	return 9090;
}
function getProxyPorts(configPath) {
	try {
		const content = fs.readFileSync(configPath, "utf-8");
		const parsed = yaml.load(content);
		if (parsed) return {
			httpPort: (typeof parsed["mixed-port"] === "number" ? parsed["mixed-port"] : void 0) ?? (typeof parsed.port === "number" ? parsed.port : 7890),
			socksPort: typeof parsed["socks-port"] === "number" ? parsed["socks-port"] : 7891
		};
	} catch {}
	return {
		httpPort: 7890,
		socksPort: 7891
	};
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
	const text = await response.text();
	if (!text) return;
	return JSON.parse(text);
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
async function testProxyDelay(proxyName, url, port) {
	const apiPort = port ?? await detectRunningPort();
	const response = await fetch(`http://127.0.0.1:${apiPort}/proxies/${encodeURIComponent(proxyName)}/delay?url=${encodeURIComponent(url)}&timeout=5000`);
	if (!response.ok) return null;
	return response.json();
}
async function getMode(port) {
	return apiCall("GET", "/configs", port ?? await detectRunningPort());
}
async function setMode(mode, port) {
	await apiCall("PUT", "/configs", port ?? await detectRunningPort(), { mode });
}
const netHelpers = { tcpPing(host, port, timeout = 5e3) {
	return new Promise((resolve) => {
		const start = Date.now();
		const socket = connect(port, host, () => {
			const latency = Date.now() - start;
			socket.destroy();
			resolve(latency);
		});
		socket.setTimeout(timeout);
		socket.on("timeout", () => {
			socket.destroy();
			resolve(null);
		});
		socket.on("error", () => {
			socket.destroy();
			resolve(null);
		});
	});
} };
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
async function updateConfig(idOrName) {
	ensureBaseDirs();
	const config = getConfig(idOrName);
	if (!config) throw new Error(`Config "${idOrName}" not found.`);
	const response = await fetch(config.url, { signal: AbortSignal.timeout(1e4) });
	if (!response.ok) throw new Error(`Failed to download config: HTTP ${response.status} ${response.statusText}`);
	const content = await response.text();
	if (!isYamlValid(content)) throw new Error("Downloaded content is not valid YAML");
	const destPath = path.join(paths.configsDir, config.fileName);
	fs.writeFileSync(destPath, content, "utf-8");
	const configs = readConfigs();
	const idx = configs.findIndex((c) => c.id === config.id);
	if (idx !== -1) {
		configs[idx].updatedAt = (/* @__PURE__ */ new Date()).toISOString();
		writeConfigs(configs);
	}
	return { ...configs[idx] };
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
const configHelpers = { getCurrentConfigPath() {
	const current = getCurrentConfig();
	if (!current) return null;
	const config = getConfig(current.configId);
	if (!config) return null;
	return getConfigFilePath(config.fileName);
} };
//#endregion
//#region src/commands/check-nodes.ts
const CONCURRENCY = 5;
const SKIP_TYPES = new Set([
	"Direct",
	"Reject",
	"Pass",
	"Compatible",
	"GLOBAL",
	"Selector",
	"URLTest",
	"Fallback",
	"LoadBalance",
	"Relay"
]);
function isTestable(type) {
	return !SKIP_TYPES.has(type);
}
const checkNodesCmd = new Command("check-nodes").description("Test TCP latency of all proxy nodes from the current config").option("--sort <direction>", "Sort by latency: ASC (ascending, default) or DESC (descending)", "ASC").action(async (options) => {
	const configPath = configHelpers.getCurrentConfigPath();
	if (!configPath) {
		console.error("❌ No current config selected. Use \"clash-cli config use <name>\" first.");
		process.exit(1);
	}
	if (!fs.existsSync(configPath)) {
		console.error(`❌ Config file not found: ${configPath}`);
		process.exit(1);
	}
	try {
		const raw = fs.readFileSync(configPath, "utf-8");
		const proxiesRaw = yaml.load(raw)?.proxies;
		if (!Array.isArray(proxiesRaw)) {
			console.error("❌ No proxies found in config.");
			process.exit(1);
		}
		const proxies = proxiesRaw.filter((p) => p != null && typeof p === "object" && typeof p.name === "string" && typeof p.type === "string" && typeof p.server === "string" && typeof p.port === "number" && isTestable(p.type));
		if (proxies.length === 0) {
			console.log("No testable proxy nodes found.");
			return;
		}
		console.log(`Testing ${proxies.length} nodes via TCP ping\n`);
		const allResults = [];
		for (let i = 0; i < proxies.length; i += CONCURRENCY) {
			const batch = proxies.slice(i, i + CONCURRENCY);
			const results = await Promise.all(batch.map(async (proxy) => {
				const delay = await netHelpers.tcpPing(proxy.server, proxy.port);
				return {
					name: proxy.name,
					type: proxy.type,
					delay
				};
			}));
			allResults.push(...results);
		}
		const sortOrder = options.sort?.toLowerCase() === "desc" ? -1 : 1;
		allResults.sort((a, b) => {
			if (a.delay === null && b.delay === null) return 0;
			if (a.delay === null) return 1;
			if (b.delay === null) return -1;
			return (a.delay - b.delay) * sortOrder;
		});
		const nameWidth = Math.max(...allResults.map((r) => r.name.length));
		console.log(`${"Proxy".padEnd(nameWidth + 2)}Type            Latency`);
		console.log(`${"─".repeat(nameWidth + 2)}${"─".repeat(16)}${"─".repeat(10)}`);
		let passed = 0;
		let failed = 0;
		for (const r of allResults) {
			const latency = r.delay !== null ? `${r.delay} ms`.padStart(9) : "timeout".padStart(9);
			console.log(`  ${r.name.padEnd(nameWidth + 2)}${r.type.padEnd(16)}${latency}`);
			if (r.delay !== null) passed++;
			else failed++;
		}
		console.log(`\n✅ ${passed} passed, ❌ ${failed} failed`);
	} catch (err) {
		console.error(`❌ Failed to check nodes: ${err instanceof Error ? err.message : err}`);
		process.exit(1);
	}
});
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
		try {
			const pid = await startMihomo(configPath);
			console.log(`🔄 Restarted proxy with new config (PID: ${pid})`);
		} catch (err) {
			console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
		}
	}
});
configCmd.command("update [nameOrId]").description("Update config(s) — re-download from subscription URL").action(async (nameOrId) => {
	if (nameOrId) {
		const numId = parseInt(nameOrId, 10);
		const idOrName = isNaN(numId) ? nameOrId : numId;
		try {
			const config = await updateConfig(idOrName);
			console.log(`✅ Updated config: ${config.name} (ID: ${config.id})`);
			const current = getCurrentConfig();
			if (current && current.configId === config.id && isRunning()) {
				const configPath = getConfigFilePath(config.fileName);
				stopMihomo();
				try {
					const pid = await startMihomo(configPath);
					console.log(`🔄 Restarted proxy with updated config (PID: ${pid})`);
				} catch (err) {
					console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
				}
			}
		} catch (err) {
			console.error(`❌ Failed to update config: ${err instanceof Error ? err.message : err}`);
			process.exit(1);
		}
		return;
	}
	const configs = listConfigs();
	if (configs.length === 0) {
		console.log("No configs to update. Use \"clash-cli config add <url>\" first.");
		return;
	}
	console.log("Updating all configs...\n");
	let updated = 0;
	let failed = 0;
	let currentUpdated = false;
	for (const c of configs) {
		process.stdout.write(`  ${c.name} (ID: ${c.id}) ... `);
		try {
			await updateConfig(c.id);
			console.log("✅");
			updated++;
			const current = getCurrentConfig();
			if (current && current.configId === c.id) currentUpdated = true;
		} catch (err) {
			console.log(`❌ ${err instanceof Error ? err.message : err}`);
			failed++;
		}
	}
	console.log(`\nDone: ${updated} updated, ${failed} failed`);
	if (currentUpdated && isRunning()) {
		const config = getConfig(getCurrentConfig().configId);
		if (config) {
			const configPath = getConfigFilePath(config.fileName);
			stopMihomo();
			try {
				const pid = await startMihomo(configPath);
				console.log(`🔄 Restarted proxy with updated config (PID: ${pid})`);
			} catch (err) {
				console.error(`❌ Failed to restart proxy: ${err instanceof Error ? err.message : err}`);
			}
		}
	}
});
//#endregion
//#region src/commands/doctor.ts
function checkMihomoPath() {
	if (checkMihomo()) return {
		status: "pass",
		message: `found — ${execSync("command -v mihomo", { encoding: "utf-8" }).trim()}`
	};
	return {
		status: "fail",
		message: "not found in PATH"
	};
}
function checkConfigDir() {
	if (fs.existsSync(paths.base)) return {
		status: "pass",
		message: paths.base
	};
	return {
		status: "fail",
		message: `${paths.base} does not exist`,
		tip: "Run \"clash-cli config add <url>\" or \"clash-cli env init\" to create it."
	};
}
function checkGeoIp() {
	const required = ["geoip.metadb", "geosite.dat"];
	const missing = required.filter((f) => !fs.existsSync(`${paths.configsDir}/${f}`));
	if (missing.length === 0) return {
		status: "pass",
		message: "all files present"
	};
	const msg = `missing: ${missing.join(", ")}`;
	return {
		status: missing.length === required.length ? "fail" : "warn",
		message: msg,
		tip: "Run \"clash-cli env init\" to download missing files."
	};
}
function checkConfigs() {
	if (!fs.existsSync(paths.configsFile)) return {
		status: "fail",
		message: "configs.json not found",
		tip: "Add a config with \"clash-cli config add <url>\"."
	};
	try {
		const raw = fs.readFileSync(paths.configsFile, "utf-8");
		JSON.parse(raw);
	} catch {
		return {
			status: "fail",
			message: "configs.json is corrupted",
			tip: "Check ~/.config/ryucode/clash-cli/configs.json"
		};
	}
	const configs = listConfigs();
	if (configs.length === 0) return {
		status: "warn",
		message: "no configs stored",
		tip: "Add a config with \"clash-cli config add <url>\"."
	};
	return {
		status: "pass",
		message: `${configs.length} config${configs.length > 1 ? "s" : ""} stored`
	};
}
function checkCurrentConfig() {
	const current = getCurrentConfig();
	if (!current) return {
		status: "warn",
		message: "no current config selected",
		tip: "Run \"clash-cli config use <name>\" to select one."
	};
	const config = getConfig(current.configId);
	if (!config) return {
		status: "fail",
		message: `"${current.configName}" (ID: ${current.configId}) — not found in config index`,
		tip: "The config was deleted. Run \"clash-cli config list\" to see available configs."
	};
	const configPath = getConfigFilePath(config.fileName);
	if (!fs.existsSync(configPath)) return {
		status: "fail",
		message: `"${config.name}" — file not found: ${configPath}`,
		tip: "The config file may have been deleted. Try re-adding it with \"clash-cli config add <url>\"."
	};
	try {
		const content = fs.readFileSync(configPath, "utf-8");
		const parsed = yaml.load(content);
		if (parsed === null || typeof parsed !== "object") return {
			status: "fail",
			message: `"${config.name}" — invalid YAML`,
			tip: "The config file may be corrupted. Re-add it with \"clash-cli config add <url>\"."
		};
	} catch {
		return {
			status: "fail",
			message: `"${config.name}" — failed to parse YAML`,
			tip: "The config file may be corrupted. Re-add it with \"clash-cli config add <url>\"."
		};
	}
	return {
		status: "pass",
		message: `"${config.name}" — ${configPath}`
	};
}
function checkProxy() {
	if (isRunning()) return {
		status: "pass",
		message: `running (PID: ${getPid()})`
	};
	return {
		status: "pass",
		message: "not running"
	};
}
function checkFzf() {
	try {
		return {
			status: "pass",
			message: `found — ${execSync("command -v fzf", { encoding: "utf-8" }).trim()}`
		};
	} catch {
		return {
			status: "warn",
			message: "not found",
			tip: "Install fzf for the \"clash-cli switch\" command (https://github.com/junegunn/fzf)."
		};
	}
}
function checkProxyEnv() {
	const httpProxy = process.env.HTTP_PROXY || process.env.http_proxy;
	const httpsProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
	const allProxy = process.env.ALL_PROXY || process.env.all_proxy;
	if (httpProxy && httpsProxy && allProxy) return {
		status: "pass",
		message: `${httpProxy}`
	};
	if (!httpProxy && !httpsProxy && !allProxy) return {
		status: "fail",
		message: "not set",
		tip: "Set HTTP_PROXY / HTTPS_PROXY for system proxy. Run \"clash-cli env proxy\" to generate export commands."
	};
	const parts = [];
	if (!httpProxy) parts.push("HTTP_PROXY");
	if (!httpsProxy) parts.push("HTTPS_PROXY");
	if (!allProxy) parts.push("ALL_PROXY");
	return {
		status: "warn",
		message: `missing: ${parts.join(", ")}`,
		tip: "Run \"clash-cli env proxy\" to generate export commands."
	};
}
async function checkApi() {
	if (!isRunning()) return {
		status: "pass",
		message: "skipped (proxy not running)"
	};
	try {
		const res = await fetch("http://127.0.0.1:9090/version", {
			method: "GET",
			signal: AbortSignal.timeout(3e3)
		});
		if (res.ok) return {
			status: "pass",
			message: "reachable on port 9090"
		};
		return {
			status: "fail",
			message: `API returned HTTP ${res.status}`
		};
	} catch {
		return {
			status: "fail",
			message: "unreachable on port 9090",
			tip: "The proxy PID exists but the API is not responding. Try \"clash-cli proxy stop\" then \"clash-cli proxy start\"."
		};
	}
}
const doctorCmd = new Command("doctor").description("Diagnose and check the clash-cli environment").action(async () => {
	const checks = [
		{
			name: "mihomo",
			run: async () => checkMihomoPath()
		},
		{
			name: "Config directory",
			run: async () => checkConfigDir()
		},
		{
			name: "GeoIP database",
			run: async () => checkGeoIp()
		},
		{
			name: "Configs",
			run: async () => checkConfigs()
		},
		{
			name: "Current config",
			run: async () => checkCurrentConfig()
		},
		{
			name: "Proxy process",
			run: async () => checkProxy()
		},
		{
			name: "fzf",
			run: async () => checkFzf()
		},
		{
			name: "Proxy env vars",
			run: async () => checkProxyEnv()
		},
		{
			name: "API",
			run: async () => checkApi()
		}
	];
	const nameWidth = Math.max(...checks.map((c) => c.name.length));
	console.log(`\n[环境检查] clash-cli Doctor`);
	console.log(`${"═".repeat(36)}\n`);
	let passed = 0;
	let failed = 0;
	let warned = 0;
	for (const check of checks) {
		const result = await check.run();
		const icon = result.status === "pass" ? "✅" : result.status === "warn" ? "⚠️" : "❌";
		const label = `${check.name}:`.padEnd(nameWidth + 2);
		console.log(`  ${icon}  ${label}${result.message}`);
		if (result.tip) console.log(`       💡 ${result.tip}`);
		if (result.status === "pass") passed++;
		else if (result.status === "fail") failed++;
		else warned++;
	}
	console.log(`\n  ${passed} passed, ${failed} failed, ${warned} warnings\n`);
});
//#endregion
//#region src/commands/env.ts
const FILES = [{
	name: "geoip.metadb",
	urlPath: "geoip.metadb"
}, {
	name: "geosite.dat",
	urlPath: "geosite.dat"
}];
const SOURCES = {
	github: "https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest",
	jsdelivr: "https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release"
};
const envCmd = new Command("env").description("Manage clash environment (GeoIP/GeoSite databases)");
envCmd.command("init").description("Download GeoIP/GeoSite database files").option("--source <name>", "Download source: github (default) or jsdelivr", "github").action(async (options) => {
	const source = options.source.toLowerCase();
	const baseUrl = SOURCES[source];
	if (!baseUrl) {
		console.error(`❌ Unknown source "${options.source}". Available: github, jsdelivr`);
		process.exit(1);
	}
	ensureBaseDirs();
	for (const file of FILES) {
		const destPath = `${paths.configsDir}/${file.name}`;
		if (fs.existsSync(destPath)) {
			console.log(`⏭  ${file.name} already exists, skipping`);
			continue;
		}
		const url = `${baseUrl}/${file.urlPath}`;
		process.stdout.write(`⬇  Downloading ${file.name} from ${source} ... `);
		try {
			const response = await fetch(url);
			if (!response.ok) {
				console.error(`failed (HTTP ${response.status})`);
				process.exit(1);
			}
			const buffer = Buffer.from(await response.arrayBuffer());
			fs.writeFileSync(destPath, buffer);
			console.log(`done (${(buffer.length / 1024 / 1024).toFixed(1)} MB)`);
		} catch (err) {
			console.error(`failed`);
			console.error(`   ${err instanceof Error ? err.message : err}`);
			process.exit(1);
		}
	}
	console.log("✅ Environment initialized");
});
envCmd.command("proxy").description("Print proxy environment variables for eval").action(() => {
	const current = getCurrentConfig();
	if (!current) {
		console.error("❌ No current config. Use \"clash-cli config use <name>\" first.");
		process.exit(1);
	}
	const config = getConfig(current.configId);
	if (!config) {
		console.error("❌ Current config not found. Please add a config first.");
		process.exit(1);
	}
	const configPath = getConfigFilePath(config.fileName);
	if (!fs.existsSync(configPath)) {
		console.error(`❌ Config file not found: ${configPath}`);
		process.exit(1);
	}
	const { httpPort, socksPort } = getProxyPorts(configPath);
	const line = `export https_proxy=http://127.0.0.1:${httpPort} && export http_proxy=http://127.0.0.1:${httpPort} && export all_proxy=socks5://127.0.0.1:${socksPort}`;
	console.log(line);
});
//#endregion
//#region src/commands/mode.ts
const MODES = [
	"rule",
	"global",
	"direct"
];
const MODE_LABELS = {
	rule: "规则模式",
	global: "全局模式",
	direct: "直连模式"
};
async function runModeInteractive() {
	let current;
	try {
		current = (await getMode()).mode;
	} catch {
		console.error("❌ Failed to get current mode. Is the proxy running?");
		process.exit(1);
	}
	console.log(`Current mode: ${current}`);
	console.log("");
	console.log("Select outbound mode:");
	MODES.forEach((m, i) => {
		const mark = m === current ? " *" : "  ";
		console.log(`  ${i + 1}) ${m} (${MODE_LABELS[m]})${mark}`);
	});
	console.log("");
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout
	});
	rl.on("SIGINT", () => {
		console.log("\n⚠️  Cancelled.");
		rl.close();
		process.exit(0);
	});
	const answer = await new Promise((resolve) => {
		rl.question("Enter number (1-3, or press Ctrl+C to cancel): ", (input) => {
			resolve(input.trim());
		});
	});
	rl.close();
	if (!answer) {
		console.log("⚠️  Cancelled.");
		process.exit(0);
	}
	const num = parseInt(answer, 10);
	if (isNaN(num) || num < 1 || num > MODES.length) {
		console.log(`❌ Invalid input. Enter a number between 1 and ${MODES.length}.`);
		process.exit(1);
	}
	const mode = MODES[num - 1];
	if (mode === current) {
		console.log(`⚠️  Already in ${mode} mode.`);
		process.exit(0);
	}
	await setMode(mode);
	console.log(`✅ Mode switched to: ${mode} (${MODE_LABELS[mode]})`);
	process.exit(0);
}
const modeCmd = new Command("mode").description("Switch outbound mode (rule / global / direct)").argument("[mode]", "rule, global, or direct").action(async (modeArg) => {
	if (modeArg) {
		const mode = modeArg.toLowerCase();
		if (!MODES.includes(mode)) {
			console.error(`❌ Unknown mode "${modeArg}". Available: ${MODES.join(", ")}`);
			process.exit(1);
		}
		try {
			if ((await getMode()).mode === mode) {
				console.log(`⚠️  Already in ${mode} mode.`);
				process.exit(0);
			}
			await setMode(mode);
			console.log(`✅ Mode switched to: ${mode} (${MODE_LABELS[mode]})`);
		} catch (err) {
			console.error(`❌ Failed to switch mode: ${err instanceof Error ? err.message : String(err)}`);
			process.exit(1);
		}
		return;
	}
	await runModeInteractive();
});
//#endregion
//#region src/commands/proxy.ts
const proxyCmd = new Command("proxy").description("Manage mihomo proxy process");
proxyCmd.command("start [nameOrId]").alias("on").description("Start the mihomo proxy with a config (or the last-used one)").action(async (nameOrId) => {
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
	const configPath = getConfigFilePath(config.fileName);
	try {
		const pid = await startMihomo(configPath);
		const mode = await getMode();
		console.log(`✅ Proxy started with config: ${config.name}`);
		console.log(`   PID:   ${pid}`);
		console.log(`   Mode:  ${mode.mode}`);
		console.log(`   Config: ${configPath}`);
		console.log(`   💡 Run "eval "$(clash-cli env proxy)"" to enable proxy in this terminal.`);
	} catch (err) {
		console.error(`❌ Failed to start proxy: ${err instanceof Error ? err.message : err}`);
		process.exit(1);
	}
});
proxyCmd.command("status").description("Show proxy process status").action(async () => {
	const running = isRunning();
	const current = getCurrentConfig();
	if (running) {
		const pid = getPid();
		console.log("✅ Proxy is running");
		console.log(`   PID:    ${pid}`);
		try {
			const data = await getProxies();
			const globalProxy = data.proxies["GLOBAL"];
			if (globalProxy?.now) {
				const mainGroup = data.proxies[globalProxy.now];
				if (mainGroup?.now) console.log(`   Node:   ${mainGroup.now}`);
			}
		} catch {}
	} else console.log("⚠️  Proxy is not running");
	if (current) console.log(`   Config: ${current.configName} (ID: ${current.configId})`);
});
proxyCmd.command("stop").alias("off").description("Stop the mihomo proxy process").action(() => {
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
//#region src/commands/test.ts
const BUILTIN_URLS = [
	"https://www.google.com",
	"https://github.com",
	"https://www.apple.com"
];
function readCustomDomains() {
	ensureBaseDirs();
	if (!fs.existsSync(paths.testDomainsFile)) return [];
	try {
		const raw = fs.readFileSync(paths.testDomainsFile, "utf-8");
		return JSON.parse(raw);
	} catch {
		return [];
	}
}
function writeCustomDomains(domains) {
	ensureBaseDirs();
	fs.writeFileSync(paths.testDomainsFile, JSON.stringify(domains, null, 2), "utf-8");
}
function normalizeUrl(input) {
	input = input.trim();
	if (!/^https?:\/\//i.test(input)) return `https://${input}`;
	return input;
}
const testCmd = new Command("test").description("Test proxy latency").action(runTest);
testCmd.command("add <domain>").description("Add a custom test domain (e.g. www.example.com or https://example.com)").action((domain) => {
	const domains = readCustomDomains();
	const normalized = normalizeUrl(domain);
	if (domains.includes(normalized)) {
		console.log(`⚠️  ${normalized} already in test list.`);
		return;
	}
	domains.push(normalized);
	writeCustomDomains(domains);
	console.log(`✅ Added test domain: ${normalized}`);
});
async function runTest() {
	const globalProxy = (await getProxies()).proxies["GLOBAL"];
	if (!globalProxy || !globalProxy.now) {
		console.error("❌ No active proxy found (GLOBAL group not available).");
		process.exit(1);
	}
	const proxyName = globalProxy.now;
	const mode = await getMode();
	const customUrls = readCustomDomains().map(normalizeUrl);
	const allUrls = [...BUILTIN_URLS, ...customUrls];
	console.log(`Proxy: ${proxyName}  Mode: ${mode.mode}\n`);
	let passed = 0;
	let failed = 0;
	for (const url of allUrls) {
		process.stdout.write(`  ${url} ... `);
		try {
			const result = await testProxyDelay(proxyName, url);
			if (result && typeof result.delay === "number") {
				console.log(`${result.delay} ms`);
				passed++;
			} else {
				console.log("timeout");
				failed++;
			}
		} catch {
			console.log("error");
			failed++;
		}
	}
	console.log(`\n✅ ${passed} passed, ❌ ${failed} failed`);
}
//#endregion
//#region src/index.ts
const program = new Command();
program.name("clash-cli").description("Manage clash subscriptions and mihomo proxy").version("1.0.0");
program.hook("preAction", (_thisCommand, actionCommand) => {
	if (actionCommand.name() === "doctor") return;
	if (!checkMihomo()) {
		console.error("❌ mihomo is not installed or not found in PATH.");
		console.error("   Please install mihomo first: https://github.com/MetaCubeX/mihomo");
		process.exit(1);
	}
});
program.addCommand(configCmd);
program.addCommand(checkNodesCmd);
program.addCommand(doctorCmd);
program.addCommand(envCmd);
program.addCommand(modeCmd);
program.addCommand(proxyCmd);
program.addCommand(testCmd);
program.command("switch").description("Select and switch to a proxy node using fzf (requires fzf installed)").action(() => {
	runSwitch().catch((err) => {
		console.error(`❌ Error: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	});
});
program.parse();
//#endregion
export {};

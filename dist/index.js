#!/usr/bin/env node

// src/index.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

// src/tools.ts
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath } from "url";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

// src/utils.ts
import { createHmac } from "crypto";
function getHmac(dataToEncrypt, key) {
  if (!dataToEncrypt || !key) {
    return "";
  }
  const hmac = createHmac("sha256", Buffer.from(key, "base64"));
  hmac.update(dataToEncrypt);
  return hmac.digest("base64");
}
function buildSophtronAuthCode(httpMethod, url, apiUserID, secret) {
  const authPath = url.substring(url.lastIndexOf("/")).toLowerCase();
  const text = httpMethod.toUpperCase() + "\n" + authPath;
  const b64Sig = getHmac(text, secret);
  return "FIApiAUTH:" + apiUserID + ":" + b64Sig + ":" + authPath;
}

// src/httpClient.ts
import axios from "axios";

// src/logger.ts
var server = null;
function setServer(s) {
  server = s;
}
function log(level, logger, data) {
  if (!server) return;
  try {
    server.sendLoggingMessage({ level, logger, data }).catch(() => {
    });
  } catch {
  }
}

// src/httpClient.ts
var HttpClient = class {
  httpInstance;
  constructor() {
    this.httpInstance = axios.create({
      timeout: 3e4
    });
  }
  async get(url, headers) {
    const urlPath = new URL(url).pathname;
    log("debug", "http", `GET ${urlPath}`);
    try {
      const response = await this.httpInstance.get(url, { headers });
      return response.data;
    } catch (error) {
      if (error.response) {
        log("warning", "http", `GET ${urlPath} failed: ${error.response.status}`);
        throw new Error(`API error ${error.response.status}: ${JSON.stringify(error.response.data)}`);
      }
      log("warning", "http", `GET ${urlPath} failed: ${error.message}`);
      throw error;
    }
  }
  async post(url, data, headers) {
    const urlPath = new URL(url).pathname;
    log("debug", "http", `POST ${urlPath}`);
    try {
      const response = await this.httpInstance.post(url, data, { headers });
      return response.data;
    } catch (error) {
      if (error.response) {
        log("warning", "http", `POST ${urlPath} failed: ${error.response.status}`);
        throw new Error(`API error ${error.response.status}: ${JSON.stringify(error.response.data)}`);
      }
      log("warning", "http", `POST ${urlPath} failed: ${error.message}`);
      throw error;
    }
  }
  async put(url, data, headers) {
    const urlPath = new URL(url).pathname;
    log("debug", "http", `PUT ${urlPath}`);
    try {
      const response = await this.httpInstance.put(url, data, { headers });
      return response.data;
    } catch (error) {
      if (error.response) {
        log("warning", "http", `PUT ${urlPath} failed: ${error.response.status}`);
        throw new Error(`API error ${error.response.status}: ${JSON.stringify(error.response.data)}`);
      }
      log("warning", "http", `PUT ${urlPath} failed: ${error.message}`);
      throw error;
    }
  }
  async del(url, headers) {
    const urlPath = new URL(url).pathname;
    log("debug", "http", `DELETE ${urlPath}`);
    try {
      const response = await this.httpInstance.delete(url, { headers });
      return response.data;
    } catch (error) {
      if (error.response) {
        log("warning", "http", `DELETE ${urlPath} failed: ${error.response.status}`);
        throw new Error(`API error ${error.response.status}: ${JSON.stringify(error.response.data)}`);
      }
      log("warning", "http", `DELETE ${urlPath} failed: ${error.message}`);
      throw error;
    }
  }
};

// src/config.ts
var config_default = {
  SophtronApiUserId: process.env.SOPHTRON_USER_ID || "",
  SophtronApiUserSecret: process.env.SOPHTRON_ACCESS_KEY || "",
  ApiServiceEndpoint: process.env.SOPHTRON_API_ENDPOINT || "https://api.sophtron.com/api",
  CustomerName: process.env.SOPHTRON_CUSTOMER_NAME || "",
  ServerName: "sophtron-mcp",
  ServerVersion: "1.0.0"
};

// src/apiClient.base.ts
var apiEndpoint = config_default.ApiServiceEndpoint;
var SophtronBaseClient = class {
  httpClient;
  constructor() {
    this.httpClient = new HttpClient();
  }
  getAuthHeaders(method, path3) {
    return {
      Authorization: buildSophtronAuthCode(
        method,
        path3,
        config_default.SophtronApiUserId,
        config_default.SophtronApiUserSecret
      )
    };
  }
  async post(path3, data) {
    const authHeader = this.getAuthHeaders("post", path3);
    return await this.httpClient.post(apiEndpoint + path3, data, authHeader);
  }
  async get(path3) {
    const authHeader = this.getAuthHeaders("get", path3);
    return await this.httpClient.get(apiEndpoint + path3, authHeader);
  }
  async put(path3, data) {
    const authHeader = this.getAuthHeaders("put", path3);
    return await this.httpClient.put(apiEndpoint + path3, data, authHeader);
  }
  async del(path3) {
    const authHeader = this.getAuthHeaders("delete", path3);
    return await this.httpClient.del(apiEndpoint + path3, authHeader);
  }
};

// src/apiClient.ts
var SophtronClient = class extends SophtronBaseClient {
  // Health check
  ping() {
    return this.get("/Institution/HealthCheckAuth");
  }
  // Institution search
  searchInstitutions(name) {
    return this.post("/Institution/GetInstitutionByName", { InstitutionName: name });
  }
  // User institution (bank connection) management
  getUserInstitutionsByUser() {
    return this.post("/UserInstitution/GetUserInstitutionsByUser", { UserID: config_default.SophtronApiUserId });
  }
  createUserInstitution(institutionId, username, password, pin) {
    return this.post("/UserInstitution/CreateUserInstitution", {
      UserID: config_default.SophtronApiUserId,
      InstitutionID: institutionId,
      UserName: username,
      Password: password,
      PIN: pin || ""
    });
  }
  retryUserInstitution(userInstitutionId) {
    return this.post("/UserInstitution/RetryAddingUserInstitution", {
      UserInstitutionID: userInstitutionId
    });
  }
  // Job management (connection status + MFA)
  getJobInfo(jobId) {
    return this.post("/Job/GetJobInformationByID", { JobID: jobId });
  }
  updateJobSecurityAnswer(jobId, answers) {
    return this.post("/Job/UpdateJobSecurityAnswer", {
      JobID: jobId,
      SecurityAnswer: answers
    });
  }
  updateJobTokenChoice(jobId, tokenChoice) {
    return this.post("/Job/UpdateJobTokenInput", {
      JobID: jobId,
      TokenChoice: tokenChoice,
      TokenInput: null,
      VerifyPhoneFlag: null
    });
  }
  updateJobTokenInput(jobId, tokenInput) {
    return this.post("/Job/UpdateJobTokenInput", {
      JobID: jobId,
      TokenChoice: null,
      TokenInput: tokenInput,
      VerifyPhoneFlag: null
    });
  }
  updateJobTokenPhoneVerify(jobId, verified) {
    return this.post("/Job/UpdateJobTokenInput", {
      JobID: jobId,
      TokenChoice: null,
      TokenInput: null,
      VerifyPhoneFlag: verified
    });
  }
  updateJobCaptchaInput(jobId, captchaInput) {
    return this.post("/Job/UpdateJobCaptcha", {
      JobID: jobId,
      CaptchaInput: captchaInput
    });
  }
  // Accounts
  getUserInstitutionAccounts(userInstitutionId) {
    return this.post("/UserInstitution/GetUserInstitutionAccounts", {
      UserInstitutionID: userInstitutionId
    });
  }
  refreshAccount(accountId) {
    return this.post("/UserInstitutionAccount/RefreshUserInstitutionAccount", {
      AccountID: accountId
    });
  }
  // Transactions
  getTransactions(accountId, startDate, endDate) {
    return this.post("/Transaction/GetTransactionsByTransactionDate", {
      AccountID: accountId,
      StartDate: startDate.toISOString(),
      EndDate: endDate.toISOString()
    });
  }
};

// src/storage.ts
import fs from "fs";
import path from "path";
import os from "os";
var dataDir = path.join(os.homedir(), ".sophtron-mcp");
var connectionsFile = path.join(dataDir, "connections.json");
function ensureDataDir() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 448 });
  }
}
function writeStore(store) {
  ensureDataDir();
  try {
    const tmp = connectionsFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 384 });
    fs.renameSync(tmp, connectionsFile);
  } catch (e) {
    log("error", "storage", `Write failed: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}
var firstLoad = true;
function loadStore() {
  ensureDataDir();
  if (fs.existsSync(connectionsFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(connectionsFile, "utf-8"));
      if (data && data.version === 1 && data.connections) {
        if (firstLoad) {
          firstLoad = false;
          log("info", "storage", `Loaded store: ${Object.keys(data.connections).length} connections`);
        }
        return data;
      }
    } catch {
      log("warning", "storage", "JSON parse failed \u2014 starting fresh");
    }
  }
  return { version: 1, connections: {} };
}
function getConnection(userInstitutionId) {
  const store = loadStore();
  return store.connections[userInstitutionId] || null;
}
function getAllConnections() {
  return loadStore().connections;
}
function saveConnectionRecord(record) {
  const store = loadStore();
  store.connections[record.userInstitutionId] = record;
  writeStore(store);
}
function setAccountSelected(userInstitutionId, accountId, selected) {
  const store = loadStore();
  const conn = store.connections[userInstitutionId];
  if (!conn) return false;
  const acct = conn.accounts[accountId];
  if (!acct) return false;
  acct.selected = selected;
  acct.lastModified = (/* @__PURE__ */ new Date()).toISOString();
  writeStore(store);
  return true;
}
function setAccountCustomName(userInstitutionId, accountId, customName) {
  const store = loadStore();
  const conn = store.connections[userInstitutionId];
  if (!conn) return false;
  const acct = conn.accounts[accountId];
  if (!acct) return false;
  acct.customName = customName;
  acct.lastModified = (/* @__PURE__ */ new Date()).toISOString();
  writeStore(store);
  return true;
}
function updateAccountSyncDate(userInstitutionId, accountId) {
  const store = loadStore();
  const conn = store.connections[userInstitutionId];
  if (!conn) return false;
  const acct = conn.accounts[accountId];
  if (!acct) return false;
  acct.lastSyncedAt = (/* @__PURE__ */ new Date()).toISOString();
  acct.lastModified = (/* @__PURE__ */ new Date()).toISOString();
  writeStore(store);
  return true;
}

// src/tools.ts
var __dirname = path2.dirname(fileURLToPath(import.meta.url));
var CONNECT_BANK_HTML = fs2.readFileSync(path2.join(__dirname, "ui", "connect-bank.html"), "utf-8");
var MANAGE_ACCOUNTS_HTML = fs2.readFileSync(path2.join(__dirname, "ui", "manage-accounts.html"), "utf-8");
var CONNECT_BANK_URI = "ui://sophtron/connect-bank.html";
var MANAGE_ACCOUNTS_URI = "ui://sophtron/manage-accounts.html";
var client = new SophtronClient();
var MAX_RESPONSE_CHARS = 5e4;
function formatError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}
function textResult(data) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  if (text.length > MAX_RESPONSE_CHARS) {
    const truncated = text.slice(0, MAX_RESPONSE_CHARS);
    const warning = `

[Response truncated from ${text.length} to ${MAX_RESPONSE_CHARS} characters. Use narrower date ranges or filters.]`;
    return { content: [{ type: "text", text: truncated + warning }] };
  }
  return { content: [{ type: "text", text }] };
}
function errorResult(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}
function mapInstitution(inst) {
  return {
    InstitutionID: inst.InstitutionID || inst.Id,
    InstitutionName: inst.InstitutionName || inst.Name,
    URL: inst.URL || inst.InstitutionUrl,
    Logo: inst.Logo || null
  };
}
function mapAccount(a) {
  return {
    AccountID: a.AccountID || a.Id,
    AccountName: a.AccountName || a.Name,
    AccountNumber: a.AccountNumber || null,
    AccountType: a.AccountType || null,
    SubType: a.SubType || null,
    Balance: a.Balance ?? null,
    BalanceCurrency: a.BalanceCurrency || "USD",
    Status: a.Status || null,
    LastUpdated: a.LastUpdated || null
  };
}
function mapTransaction(t) {
  return {
    TransactionID: t.TransactionID || t.Id,
    Date: t.TransactionDate || t.Date,
    PostDate: t.PostDate || null,
    Description: t.Description || "",
    Amount: t.Amount ?? 0,
    Currency: t.Currency || "USD",
    Type: t.Type || null,
    Status: t.Status || null
  };
}
function mapConnection(c) {
  return {
    UserInstitutionID: c.UserInstitutionID || c.Id,
    InstitutionID: c.InstitutionID,
    InstitutionName: c.InstitutionName || null,
    LastModified: c.LastModified || null
  };
}
function mapJob(job) {
  if (!job) return null;
  return {
    JobID: job.JobID || job.Id,
    UserInstitutionID: job.UserInstitutionID || null,
    SuccessFlag: job.SuccessFlag ?? null,
    LastStatus: job.LastStatus || null,
    SecurityQuestion: job.SecurityQuestion || null,
    TokenMethod: job.TokenMethod || null,
    TokenSentFlag: job.TokenSentFlag ?? null,
    TokenRead: job.TokenRead ?? null,
    CaptchaImage: job.CaptchaImage ?? null
  };
}
function mapConnectionResult(result) {
  if (!result) return null;
  return {
    JobID: result.JobID || null,
    UserInstitutionID: result.UserInstitutionID || null
  };
}
function mapRefreshResult(result) {
  if (!result) return null;
  return {
    JobID: result.JobID || null,
    Status: result.Status || result.LastStatus || null
  };
}
function registerTools(server3) {
  registerAppResource(
    server3,
    CONNECT_BANK_URI,
    CONNECT_BANK_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [{ uri: CONNECT_BANK_URI, mimeType: RESOURCE_MIME_TYPE, text: CONNECT_BANK_HTML }]
    })
  );
  registerAppResource(
    server3,
    MANAGE_ACCOUNTS_URI,
    MANAGE_ACCOUNTS_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [{ uri: MANAGE_ACCOUNTS_URI, mimeType: RESOURCE_MIME_TYPE, text: MANAGE_ACCOUNTS_HTML }]
    })
  );
  registerAppTool(
    server3,
    "connect_bank",
    {
      title: "Connect Bank Account",
      description: "Launch an interactive wizard to connect a new bank or credit card account. Renders a guided UI for searching institutions, entering credentials, and handling MFA verification.",
      inputSchema: {},
      _meta: { ui: { resourceUri: CONNECT_BANK_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async () => {
      log("info", "tools.connect_bank", "Opened wizard");
      return textResult({ status: "ready", message: "Bank connection wizard launched." });
    }
  );
  registerAppTool(
    server3,
    "manage_accounts",
    {
      title: "Manage Bank Accounts",
      description: "Open the account management UI to select, rename, and organize your linked bank accounts.",
      inputSchema: {},
      _meta: { ui: { resourceUri: MANAGE_ACCOUNTS_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async () => {
      log("info", "tools.manage_accounts", "Opened management UI");
      return textResult({ status: "ready", message: "Account management UI launched." });
    }
  );
  server3.registerTool(
    "search_institutions",
    {
      title: "Search Institutions",
      description: "Search for banks and financial institutions by name",
      inputSchema: { query: z.string().describe("Bank or institution name") }
    },
    async ({ query }) => {
      try {
        const raw = await client.searchInstitutions(query);
        const results = Array.isArray(raw) ? raw.slice(0, 25).map(mapInstitution) : [];
        log("info", "tools.search_institutions", `query="${query}" results=${results.length}`);
        return textResult(results);
      } catch (e) {
        log("error", "tools.search_institutions", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "create_connection",
    {
      title: "Create Bank Connection",
      description: "Create a new bank connection with login credentials. Returns a job ID for polling.",
      inputSchema: {
        institutionId: z.string().describe("Institution ID from search results"),
        username: z.string().describe("Bank login username"),
        password: z.string().describe("Bank login password"),
        pin: z.string().optional().describe("PIN if required")
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async ({ institutionId, username, password, pin }) => {
      try {
        log("info", "tools.create_connection", `institutionId=${institutionId}`);
        const result = await client.createUserInstitution(institutionId, username, password, pin);
        return textResult(mapConnectionResult(result));
      } catch (e) {
        log("error", "tools.create_connection", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "poll_job",
    {
      title: "Poll Job Status",
      description: 'Check the status of a connection or refresh job. Poll every 4-5 seconds. If MFA fields appear (SecurityQuestion, TokenMethod, TokenSentFlag, CaptchaImage), use answer_mfa. Done when LastStatus is "Completed" \u2014 SuccessFlag true or null means success, false means failure. Refresh jobs may never set SuccessFlag.',
      inputSchema: { jobId: z.string().describe("Job ID from create_connection or refresh_account") }
    },
    async ({ jobId }) => {
      try {
        const job = await client.getJobInfo(jobId);
        const mapped = mapJob(job);
        log("debug", "tools.poll_job", `jobId=${jobId} status=${mapped?.LastStatus} success=${mapped?.SuccessFlag}`);
        const jobDone = mapped?.SuccessFlag === true || mapped?.LastStatus === "Completed" && mapped?.SuccessFlag !== false;
        if (jobDone) {
          const connId = mapped.UserInstitutionID;
          if (connId) {
            const conn = getConnection(connId);
            if (conn) {
              for (const accountId of Object.keys(conn.accounts)) {
                updateAccountSyncDate(connId, accountId);
              }
            }
          } else {
            const all = getAllConnections();
            for (const conn of Object.values(all)) {
              for (const accountId of Object.keys(conn.accounts)) {
                updateAccountSyncDate(conn.userInstitutionId, accountId);
              }
            }
          }
        }
        return textResult(mapped);
      } catch (e) {
        log("error", "tools.poll_job", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "answer_mfa",
    {
      title: "Answer MFA Challenge",
      description: "Submit an MFA response (security question answer, verification code, captcha, etc.)",
      inputSchema: {
        jobId: z.string().describe("Job ID"),
        type: z.enum(["security_answer", "token_choice", "token_input", "token_phone", "captcha"]).describe("Type of MFA challenge"),
        value: z.string().describe("The answer/code/choice")
      },
      annotations: { readOnlyHint: false }
    },
    async ({ jobId, type, value }) => {
      try {
        log("info", "tools.answer_mfa", `jobId=${jobId} type=${type}`);
        let result;
        switch (type) {
          case "security_answer":
            result = await client.updateJobSecurityAnswer(jobId, value);
            break;
          case "token_choice":
            result = await client.updateJobTokenChoice(jobId, value);
            break;
          case "token_input":
            result = await client.updateJobTokenInput(jobId, value);
            break;
          case "token_phone":
            result = await client.updateJobTokenPhoneVerify(jobId, value === "true");
            break;
          case "captcha":
            result = await client.updateJobCaptchaInput(jobId, value);
            break;
        }
        return textResult(result || { ok: true });
      } catch (e) {
        log("error", "tools.answer_mfa", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "get_connection_accounts",
    {
      title: "Get Connection Accounts",
      description: "List accounts for a specific bank connection",
      inputSchema: { userInstitutionId: z.string().describe("UserInstitution ID from the connection") }
    },
    async ({ userInstitutionId }) => {
      try {
        const raw = await client.getUserInstitutionAccounts(userInstitutionId);
        const accounts = Array.isArray(raw) ? raw.map(mapAccount) : [];
        log("debug", "tools.get_connection_accounts", `connectionId=${userInstitutionId} accounts=${accounts.length}`);
        return textResult(accounts);
      } catch (e) {
        log("error", "tools.get_connection_accounts", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "save_account_preferences",
    {
      title: "Save Account Preferences",
      description: "Save account selection and custom names after connecting a bank. Called by the wizard after the user configures their accounts.",
      inputSchema: {
        userInstitutionId: z.string().describe("UserInstitution ID"),
        institutionId: z.string().describe("Institution ID"),
        institutionName: z.string().describe("Institution display name"),
        institutionLogo: z.string().nullable().optional().describe("Institution logo URL"),
        institutionUrl: z.string().nullable().optional().describe("Institution website URL"),
        accounts: z.array(z.object({
          accountId: z.string(),
          originalName: z.string(),
          customName: z.string().nullable().optional(),
          selected: z.boolean()
        })).describe("Account preferences")
      },
      annotations: { readOnlyHint: false }
    },
    async ({ userInstitutionId, institutionId, institutionName, institutionLogo, institutionUrl, accounts }) => {
      try {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const existing = getConnection(userInstitutionId);
        const accountRecords = {};
        for (const a of accounts) {
          const prev = existing?.accounts[a.accountId];
          accountRecords[a.accountId] = {
            accountId: a.accountId,
            originalName: a.originalName,
            customName: a.customName ?? prev?.customName ?? null,
            selected: a.selected,
            lastSyncedAt: prev?.lastSyncedAt ?? null,
            addedAt: prev?.addedAt ?? now,
            lastModified: now
          };
        }
        const record = {
          userInstitutionId,
          institutionId,
          institutionName,
          institutionLogo: institutionLogo ?? null,
          institutionUrl: institutionUrl ?? null,
          connectedAt: existing?.connectedAt ?? now,
          accounts: accountRecords
        };
        saveConnectionRecord(record);
        const selectedCount = accounts.filter((a) => a.selected).length;
        log("info", "tools.save_account_preferences", `connectionId=${userInstitutionId} selected=${selectedCount}/${accounts.length}`);
        return textResult({ ok: true, selectedCount, totalCount: accounts.length });
      } catch (e) {
        log("error", "tools.save_account_preferences", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "get_account_preferences",
    {
      title: "Get Account Preferences",
      description: "Read stored account preferences (selection, custom names) for a connection.",
      inputSchema: {
        userInstitutionId: z.string().describe("UserInstitution ID")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ userInstitutionId }) => {
      try {
        const conn = getConnection(userInstitutionId);
        log("debug", "tools.get_account_preferences", `connectionId=${userInstitutionId}`);
        if (!conn) return errorResult("Connection not found in local storage.");
        return textResult(conn);
      } catch (e) {
        log("error", "tools.get_account_preferences", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "rename_account",
    {
      title: "Rename Account",
      description: "Set or clear a custom display name for a bank account. Pass null to restore the original name.",
      inputSchema: {
        userInstitutionId: z.string().describe("UserInstitution ID"),
        accountId: z.string().describe("Account ID"),
        customName: z.string().nullable().describe("Custom display name, or null to restore original")
      },
      annotations: { readOnlyHint: false }
    },
    async ({ userInstitutionId, accountId, customName }) => {
      try {
        const ok = setAccountCustomName(userInstitutionId, accountId, customName);
        log("info", "tools.rename_account", `connectionId=${userInstitutionId} accountId=${accountId} hasCustomName=${customName != null}`);
        if (!ok) return errorResult("Account not found.");
        return textResult({ ok: true, customName });
      } catch (e) {
        log("error", "tools.rename_account", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "toggle_account",
    {
      title: "Toggle Account Visibility",
      description: "Show or hide a bank account from the active list.",
      inputSchema: {
        userInstitutionId: z.string().describe("UserInstitution ID"),
        accountId: z.string().describe("Account ID"),
        selected: z.boolean().describe("true to show, false to hide")
      },
      annotations: { readOnlyHint: false }
    },
    async ({ userInstitutionId, accountId, selected }) => {
      try {
        const ok = setAccountSelected(userInstitutionId, accountId, selected);
        log("info", "tools.toggle_account", `connectionId=${userInstitutionId} accountId=${accountId} selected=${selected}`);
        if (!ok) return errorResult("Account not found.");
        return textResult({ ok: true, selected });
      } catch (e) {
        log("error", "tools.toggle_account", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "list_connections",
    {
      title: "List Bank Connections",
      description: "List all linked bank connections (UserInstitutions) for this account, with local storage overlays (logo, selected account count).",
      annotations: { readOnlyHint: true }
    },
    async () => {
      try {
        const connections = await client.getUserInstitutionsByUser();
        if (!connections || Array.isArray(connections) && connections.length === 0) {
          return textResult("No bank connections found. Use connect_bank to link an account.");
        }
        const localStore = getAllConnections();
        const enriched = (Array.isArray(connections) ? connections : []).map((c) => {
          const mapped = mapConnection(c);
          const local = localStore[mapped.UserInstitutionID];
          return {
            ...mapped,
            InstitutionName: mapped.InstitutionName || local?.institutionName || null,
            _local: local ? {
              institutionLogo: local.institutionLogo,
              institutionUrl: local.institutionUrl,
              institutionName: local.institutionName,
              selectedAccountCount: Object.values(local.accounts).filter((a) => a.selected).length,
              totalAccountCount: Object.keys(local.accounts).length,
              connectedAt: local.connectedAt
            } : null
          };
        });
        log("debug", "tools.list_connections", `connections=${enriched.length}`);
        return textResult(enriched);
      } catch (e) {
        log("error", "tools.list_connections", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "list_accounts",
    {
      title: "List Accounts",
      description: "List accounts for a bank connection. By default only shows selected (active) accounts with custom name overrides. Use includeAll to show hidden accounts too.",
      inputSchema: {
        userInstitutionId: z.string().describe("UserInstitution ID"),
        includeAll: z.boolean().optional().describe("Include hidden/deselected accounts (default: false)")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ userInstitutionId, includeAll }) => {
      try {
        const raw = await client.getUserInstitutionAccounts(userInstitutionId);
        if (!raw || !Array.isArray(raw) || raw.length === 0) {
          return textResult([]);
        }
        const local = getConnection(userInstitutionId);
        const result = raw.map((a) => {
          const mapped = mapAccount(a);
          const localAcct = local?.accounts[mapped.AccountID];
          return {
            ...mapped,
            _displayName: localAcct?.customName || mapped.AccountName || "Account",
            _originalName: localAcct?.originalName || mapped.AccountName || "Account",
            _customName: localAcct?.customName || null,
            _selected: localAcct?.selected ?? true,
            _lastSyncedAt: localAcct?.lastSyncedAt || null
          };
        }).filter((a) => includeAll || a._selected);
        log("debug", "tools.list_accounts", `connectionId=${userInstitutionId} accounts=${result.length} includeAll=${!!includeAll}`);
        return textResult(result);
      } catch (e) {
        log("error", "tools.list_accounts", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "get_transactions",
    {
      title: "Get Transactions",
      description: "Get transactions for a bank account. Defaults to last 90 days.",
      inputSchema: {
        accountId: z.string().describe("Account ID"),
        startDate: z.string().optional().describe("Start date (YYYY-MM-DD). Defaults to 90 days ago."),
        endDate: z.string().optional().describe("End date (YYYY-MM-DD). Defaults to today.")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ accountId, startDate, endDate }) => {
      try {
        const end = endDate ? new Date(endDate) : /* @__PURE__ */ new Date();
        const start = startDate ? new Date(startDate) : new Date(end.getTime() - 90 * 24 * 60 * 60 * 1e3);
        const raw = await client.getTransactions(accountId, start, end);
        if (!raw || Array.isArray(raw) && raw.length === 0) {
          return textResult("No transactions found for this period.");
        }
        const transactions = Array.isArray(raw) ? raw.map(mapTransaction) : raw;
        log("debug", "tools.get_transactions", `accountId=${accountId} range=${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)} count=${Array.isArray(transactions) ? transactions.length : "N/A"}`);
        return textResult(transactions);
      } catch (e) {
        log("error", "tools.get_transactions", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
  server3.registerTool(
    "refresh_account",
    {
      title: "Refresh Account",
      description: "Trigger a fresh data pull from the bank for a specific account. Returns a job ID. IMPORTANT: You must poll this job with poll_job (every 4-5 seconds) just like a new connection \u2014 the bank may require MFA during refresh. Use answer_mfa if MFA fields appear. Poll until SuccessFlag is true or false.",
      inputSchema: {
        accountId: z.string().describe("Account ID to refresh")
      },
      annotations: { readOnlyHint: false }
    },
    async ({ accountId }) => {
      try {
        const result = await client.refreshAccount(accountId);
        const mapped = mapRefreshResult(result);
        log("info", "tools.refresh_account", `accountId=${accountId} result=${JSON.stringify(mapped)}`);
        return textResult(mapped);
      } catch (e) {
        log("error", "tools.refresh_account", `Failed: ${formatError(e)}`);
        return errorResult(formatError(e));
      }
    }
  );
}

// src/index.ts
if (!config_default.SophtronApiUserId || !config_default.SophtronApiUserSecret) {
  console.error("Missing required environment variables: SOPHTRON_USER_ID and SOPHTRON_ACCESS_KEY must be set.");
  process.exit(1);
}
var server2 = new McpServer({
  name: config_default.ServerName,
  version: config_default.ServerVersion
}, {
  capabilities: {
    tools: {},
    resources: {},
    logging: {}
  }
});
setServer(server2);
registerTools(server2);
var transport = new StdioServerTransport();
await server2.connect(transport);

/**
 * NotebookLMClient — namespaced facade over the domain APIs.
 *
 * Mirrors the `notebooklm.NotebookLMClient` shape from notebooklm-py so
 * porting examples between the two is mostly mechanical.
 *
 * Implementation note: namespaces are bound in the constructor body (not
 * as field initializers) because field initializers run before parameter
 * properties are assigned, and they need `this.rpc`.
 */

import { resolveAuth } from "../auth.js";
import { getConfig } from "../config.js";
import { RpcClient } from "../rpc/client.js";

import * as artifactsApi from "./artifacts.js";
import * as chatApi from "./chat.js";
import * as notebooksApi from "./notebooks.js";
import * as notesApi from "./notes.js";
import * as researchApi from "./research.js";
import * as settingsApi from "./settings.js";
import * as sharingApi from "./sharing.js";
import * as sourcesApi from "./sources.js";

export class NotebookLMClient {
  readonly rpc: RpcClient;

  readonly notebooks: {
    list: () => ReturnType<typeof notebooksApi.listNotebooks>;
    create: (title: string) => ReturnType<typeof notebooksApi.createNotebook>;
    delete: (id: string) => ReturnType<typeof notebooksApi.deleteNotebook>;
    rename: (id: string, title: string) => ReturnType<typeof notebooksApi.renameNotebook>;
    raw: (id: string) => ReturnType<typeof notebooksApi.getNotebookRaw>;
  };

  readonly sources: {
    list: (notebookId: string) => ReturnType<typeof sourcesApi.listSources>;
    find: (notebookId: string, sourceId: string) => ReturnType<typeof sourcesApi.findSource>;
    addUrl: (notebookId: string, url: string, title?: string) => ReturnType<typeof sourcesApi.addUrl>;
    addYoutube: (notebookId: string, url: string) => ReturnType<typeof sourcesApi.addYoutube>;
    addText: (notebookId: string, content: string, title?: string) => ReturnType<typeof sourcesApi.addText>;
    delete: (notebookId: string, sourceId: string) => ReturnType<typeof sourcesApi.deleteSource>;
    rename: (notebookId: string, sourceId: string, newTitle: string) => ReturnType<typeof sourcesApi.renameSource>;
    refresh: (notebookId: string, sourceId: string) => ReturnType<typeof sourcesApi.refreshSource>;
    fulltext: (notebookId: string, sourceId: string) => ReturnType<typeof sourcesApi.getFulltext>;
    guide: (notebookId: string, sourceId: string) => ReturnType<typeof sourcesApi.getGuide>;
    waitFor: (notebookId: string, sourceId: string, timeoutMs: number) => ReturnType<typeof sourcesApi.waitForSource>;
  };

  readonly chat: {
    ask: (args: Parameters<typeof chatApi.ask>[1]) => ReturnType<typeof chatApi.ask>;
    history: (notebookId: string, conversationId: string, limit?: number) => ReturnType<typeof chatApi.getConversationTurns>;
    lastConversationId: (notebookId: string) => ReturnType<typeof chatApi.getLastConversationId>;
    configure: (notebookId: string, options: Parameters<typeof chatApi.configureChat>[2]) => ReturnType<typeof chatApi.configureChat>;
  };

  readonly artifacts: {
    list: (notebookId: string) => ReturnType<typeof artifactsApi.listArtifacts>;
    get: (notebookId: string, id: string) => ReturnType<typeof artifactsApi.getArtifact>;
    delete: (notebookId: string, id: string) => ReturnType<typeof artifactsApi.deleteArtifact>;
    rename: (notebookId: string, id: string, title: string) => ReturnType<typeof artifactsApi.renameArtifact>;
    waitFor: (notebookId: string, id: string, timeoutMs: number) => ReturnType<typeof artifactsApi.waitForArtifact>;
    generateAudio: (args: Parameters<typeof artifactsApi.generateAudio>[1]) => ReturnType<typeof artifactsApi.generateAudio>;
    generateVideo: (args: Parameters<typeof artifactsApi.generateVideo>[1]) => ReturnType<typeof artifactsApi.generateVideo>;
    generateCinematicVideo: (args: Parameters<typeof artifactsApi.generateCinematicVideo>[1]) => ReturnType<typeof artifactsApi.generateCinematicVideo>;
    generateReport: (args: Parameters<typeof artifactsApi.generateReport>[1]) => ReturnType<typeof artifactsApi.generateReport>;
    generateQuiz: (args: Parameters<typeof artifactsApi.generateQuiz>[1]) => ReturnType<typeof artifactsApi.generateQuiz>;
    generateFlashcards: (args: Parameters<typeof artifactsApi.generateFlashcards>[1]) => ReturnType<typeof artifactsApi.generateFlashcards>;
    generateInfographic: (args: Parameters<typeof artifactsApi.generateInfographic>[1]) => ReturnType<typeof artifactsApi.generateInfographic>;
    generateSlideDeck: (args: Parameters<typeof artifactsApi.generateSlideDeck>[1]) => ReturnType<typeof artifactsApi.generateSlideDeck>;
    generateDataTable: (args: Parameters<typeof artifactsApi.generateDataTable>[1]) => ReturnType<typeof artifactsApi.generateDataTable>;
    generateMindMap: (args: Parameters<typeof artifactsApi.generateMindMap>[1]) => ReturnType<typeof artifactsApi.generateMindMap>;
    reviseSlide: (args: Parameters<typeof artifactsApi.reviseSlide>[1]) => ReturnType<typeof artifactsApi.reviseSlide>;
    interactiveHtml: (notebookId: string, id: string) => ReturnType<typeof artifactsApi.getInteractiveHtml>;
    extractDownload: typeof artifactsApi.extractDownload;
    exportSlideDeck: (notebookId: string, id: string, format?: "pdf" | "pptx") => ReturnType<typeof artifactsApi.exportSlideDeck>;
  };

  readonly notes: {
    list: (notebookId: string) => ReturnType<typeof notesApi.listNotes>;
    create: (args: Parameters<typeof notesApi.createNote>[1]) => ReturnType<typeof notesApi.createNote>;
    update: (args: Parameters<typeof notesApi.updateNote>[1]) => ReturnType<typeof notesApi.updateNote>;
    delete: (notebookId: string, noteId: string) => ReturnType<typeof notesApi.deleteNote>;
  };

  readonly research: {
    start: (args: Parameters<typeof researchApi.startResearch>[1]) => ReturnType<typeof researchApi.startResearch>;
    poll: (notebookId: string) => ReturnType<typeof researchApi.pollResearch>;
    import: (args: Parameters<typeof researchApi.importResearch>[1]) => ReturnType<typeof researchApi.importResearch>;
    waitFor: (notebookId: string, timeoutMs: number) => ReturnType<typeof researchApi.waitForResearch>;
  };

  readonly sharing: {
    status: (notebookId: string) => ReturnType<typeof sharingApi.getShareStatus>;
    setPublic: (args: Parameters<typeof sharingApi.setPublicAccess>[1]) => ReturnType<typeof sharingApi.setPublicAccess>;
    setViewLevel: (notebookId: string, level: "FULL_NOTEBOOK" | "CHAT_ONLY") => ReturnType<typeof sharingApi.setViewLevel>;
    addUser: (args: Parameters<typeof sharingApi.shareWithUser>[1]) => ReturnType<typeof sharingApi.shareWithUser>;
    removeUser: (notebookId: string, email: string) => ReturnType<typeof sharingApi.removeUser>;
  };

  readonly settings: {
    getLanguage: () => ReturnType<typeof settingsApi.getLanguage>;
    setLanguage: (code: string) => ReturnType<typeof settingsApi.setLanguage>;
  };

  constructor(rpc: RpcClient) {
    this.rpc = rpc;

    this.notebooks = {
      list: () => notebooksApi.listNotebooks(rpc),
      create: (title) => notebooksApi.createNotebook(rpc, title),
      delete: (id) => notebooksApi.deleteNotebook(rpc, id),
      rename: (id, title) => notebooksApi.renameNotebook(rpc, id, title),
      raw: (id) => notebooksApi.getNotebookRaw(rpc, id),
    };

    this.sources = {
      list: (notebookId) => sourcesApi.listSources(rpc, notebookId),
      find: (notebookId, sourceId) => sourcesApi.findSource(rpc, notebookId, sourceId),
      addUrl: (notebookId, url, title) => sourcesApi.addUrl(rpc, notebookId, url, title),
      addYoutube: (notebookId, url) => sourcesApi.addYoutube(rpc, notebookId, url),
      addText: (notebookId, content, title) => sourcesApi.addText(rpc, notebookId, content, title),
      delete: (notebookId, sourceId) => sourcesApi.deleteSource(rpc, notebookId, sourceId),
      rename: (notebookId, sourceId, newTitle) => sourcesApi.renameSource(rpc, notebookId, sourceId, newTitle),
      refresh: (notebookId, sourceId) => sourcesApi.refreshSource(rpc, notebookId, sourceId),
      fulltext: (notebookId, sourceId) => sourcesApi.getFulltext(rpc, notebookId, sourceId),
      guide: (notebookId, sourceId) => sourcesApi.getGuide(rpc, notebookId, sourceId),
      waitFor: (notebookId, sourceId, timeoutMs) => sourcesApi.waitForSource(rpc, notebookId, sourceId, timeoutMs),
    };

    this.chat = {
      ask: (args) => chatApi.ask(rpc, args),
      history: (notebookId, conversationId, limit) => chatApi.getConversationTurns(rpc, notebookId, conversationId, limit),
      lastConversationId: (notebookId) => chatApi.getLastConversationId(rpc, notebookId),
      configure: (notebookId, options) => chatApi.configureChat(rpc, notebookId, options),
    };

    this.artifacts = {
      list: (notebookId) => artifactsApi.listArtifacts(rpc, notebookId),
      get: (notebookId, id) => artifactsApi.getArtifact(rpc, notebookId, id),
      delete: (notebookId, id) => artifactsApi.deleteArtifact(rpc, notebookId, id),
      rename: (notebookId, id, title) => artifactsApi.renameArtifact(rpc, notebookId, id, title),
      waitFor: (notebookId, id, timeoutMs) => artifactsApi.waitForArtifact(rpc, notebookId, id, timeoutMs),
      generateAudio: (args) => artifactsApi.generateAudio(rpc, args),
      generateVideo: (args) => artifactsApi.generateVideo(rpc, args),
      generateCinematicVideo: (args) => artifactsApi.generateCinematicVideo(rpc, args),
      generateReport: (args) => artifactsApi.generateReport(rpc, args),
      generateQuiz: (args) => artifactsApi.generateQuiz(rpc, args),
      generateFlashcards: (args) => artifactsApi.generateFlashcards(rpc, args),
      generateInfographic: (args) => artifactsApi.generateInfographic(rpc, args),
      generateSlideDeck: (args) => artifactsApi.generateSlideDeck(rpc, args),
      generateDataTable: (args) => artifactsApi.generateDataTable(rpc, args),
      generateMindMap: (args) => artifactsApi.generateMindMap(rpc, args),
      reviseSlide: (args) => artifactsApi.reviseSlide(rpc, args),
      interactiveHtml: (notebookId, id) => artifactsApi.getInteractiveHtml(rpc, notebookId, id),
      extractDownload: artifactsApi.extractDownload,
      exportSlideDeck: (notebookId, id, format) => artifactsApi.exportSlideDeck(rpc, notebookId, id, format),
    };

    this.notes = {
      list: (notebookId) => notesApi.listNotes(rpc, notebookId),
      create: (args) => notesApi.createNote(rpc, args),
      update: (args) => notesApi.updateNote(rpc, args),
      delete: (notebookId, noteId) => notesApi.deleteNote(rpc, notebookId, noteId),
    };

    this.research = {
      start: (args) => researchApi.startResearch(rpc, args),
      poll: (notebookId) => researchApi.pollResearch(rpc, notebookId),
      import: (args) => researchApi.importResearch(rpc, args),
      waitFor: (notebookId, timeoutMs) => researchApi.waitForResearch(rpc, notebookId, timeoutMs),
    };

    this.sharing = {
      status: (notebookId) => sharingApi.getShareStatus(rpc, notebookId),
      setPublic: (args) => sharingApi.setPublicAccess(rpc, args),
      setViewLevel: (notebookId, level) => sharingApi.setViewLevel(rpc, notebookId, level),
      addUser: (args) => sharingApi.shareWithUser(rpc, args),
      removeUser: (notebookId, email) => sharingApi.removeUser(rpc, notebookId, email),
    };

    this.settings = {
      getLanguage: () => settingsApi.getLanguage(rpc),
      setLanguage: (code) => settingsApi.setLanguage(rpc, code),
    };
  }

  static async fromEnv(): Promise<NotebookLMClient> {
    const cfg = getConfig();
    const tokens = await resolveAuth({
      ...(cfg.storagePath !== undefined ? { storagePath: cfg.storagePath } : {}),
      ...(cfg.authJson !== undefined ? { authJson: cfg.authJson } : {}),
      ...(cfg.explicitCookies !== undefined ? { explicitCookies: cfg.explicitCookies } : {}),
      ...(cfg.explicitCsrf !== undefined ? { explicitCsrf: cfg.explicitCsrf } : {}),
      ...(cfg.explicitSessionId !== undefined ? { explicitSessionId: cfg.explicitSessionId } : {}),
    });
    return new NotebookLMClient(new RpcClient(tokens));
  }
}

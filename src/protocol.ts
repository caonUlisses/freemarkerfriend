/** Types shared between the extension (client) and the LSP server. */

export interface ExtraModelAttributeSetting {
  /** Glob relative to the template (for example `users`, a slash and two asterisks). */
  views?: string;
  name: string;
  /** Optional Java type, for example `com.example.User`. */
  type?: string;
}

export interface ClientSettings {
  springEnabled: boolean;
  controllerCodeLens: boolean;
  formatIndentHtml: boolean;
  extraModelAttributes: ExtraModelAttributeSetting[];
  additionalTemplateRoots: string[];
}

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  springEnabled: true,
  controllerCodeLens: true,
  formatIndentHtml: true,
  extraModelAttributes: [],
  additionalTemplateRoots: []
};

export interface InitializationOptions {
  settings: ClientSettings;
}

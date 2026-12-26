/** Tipos compartilhados entre a extensão (cliente) e o servidor LSP. */

export interface ExtraModelAttributeSetting {
  /** Glob relativo ao template (por exemplo `users` seguido de barra e dois asteriscos). */
  views?: string;
  name: string;
  /** Tipo Java opcional, por exemplo `com.example.User`. */
  type?: string;
}

export interface ClientSettings {
  springEnabled: boolean;
  extraModelAttributes: ExtraModelAttributeSetting[];
  additionalTemplateRoots: string[];
}

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  springEnabled: true,
  extraModelAttributes: [],
  additionalTemplateRoots: []
};

export interface InitializationOptions {
  settings: ClientSettings;
}

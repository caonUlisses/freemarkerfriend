import * as path from 'node:path';
import { JavaFileInfo } from './java';
import { JavaTypeIndex, ResolvedType } from './types';

export interface ModelAttribute {
  name: string;
  type?: ResolvedType;
  /** E.g. `com.example.UsersController#list` or "configuration". */
  origin: string;
  source: 'add-attribute' | 'model-attribute-param' | 'model-attribute-method' | 'extra';
}

export interface TemplateBinding {
  templatePath: string;
  viewName: string;
  controllerFqn: string;
  methodName: string;
  attributes: ModelAttribute[];
}

export interface BindingProject {
  templateRoots: string[];
  suffix: string;
  javaFiles: JavaFileInfo[];
  knownTemplatePaths: Set<string>;
}

/**
 * Converts controllers into template → attributes bindings. A `users/list` view
 * with suffix `.ftl` corresponds to `<templateRoot>/users/list.ftl`.
 */
export function buildTemplateBindings(project: BindingProject): TemplateBinding[] {
  const index = new JavaTypeIndex(project.javaFiles);
  const bindings: TemplateBinding[] = [];

  for (const file of project.javaFiles) {
    for (const cls of file.classes) {
      if (!cls.isController) continue;
      const context = { packageName: cls.packageName, imports: cls.imports };
      for (const handler of cls.handlers) {
        const attributes: ModelAttribute[] = handler.attributes.map(attr => ({
          name: attr.name,
          type: attr.type ? index.resolveType(attr.type, context) : undefined,
          origin: `${cls.fqn}#${handler.methodName}`,
          source: attr.source
        }));

        for (const view of handler.views) {
          for (const root of project.templateRoots) {
            const rootAbs = path.resolve(root);
            const relative = view.replace(/^\/+/, '');
            const templatePath = path.resolve(rootAbs, relative + project.suffix);
            if (!isInsideRoot(rootAbs, templatePath)) continue;
            if (!project.knownTemplatePaths.has(templatePath)) continue;
            bindings.push({
              templatePath,
              viewName: view,
              controllerFqn: cls.fqn,
              methodName: handler.methodName,
              attributes
            });
          }
        }
      }
    }
  }
  return bindings;
}

function isInsideRoot(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export function groupBindingsByTemplate(bindings: TemplateBinding[]): Map<string, TemplateBinding[]> {
  const map = new Map<string, TemplateBinding[]>();
  for (const binding of bindings) {
    const list = map.get(binding.templatePath) ?? [];
    list.push(binding);
    map.set(binding.templatePath, list);
  }
  return map;
}

export interface SpringRouteInfo {
  /** Normalized route path, for example `/products/{id}`. */
  path: string;
  /** Uppercase HTTP methods; an empty list means any method. */
  httpMethods: string[];
  controllerFqn: string;
  methodName: string;
}

import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient;
}



if (process.env.NODE_ENV !== "production") {
  // Vite can preserve globalThis across hot reloads. If the Prisma schema
  // gained a model, replace a client created from the previous generated
  // schema so new route code doesn't read an undefined model delegate.
  if (
    !global.prismaGlobal ||
    !Reflect.has(global.prismaGlobal, "widgetCustomization")
  ) {
    global.prismaGlobal = new PrismaClient();
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient();

export default prisma;

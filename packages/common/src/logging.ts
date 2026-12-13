type LogArgs = readonly unknown[];

export const logError = (...args: LogArgs): void => {
  console.error(...args);
};

export const logWarn = (...args: LogArgs): void => {
  console.warn(...args);
};

export const logInfo = (...args: LogArgs): void => {
  console.info(...args);
};

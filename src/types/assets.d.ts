declare module '*.sql' {
  const sql: string;
  export default sql;
}

declare module '*.css' {
  const filePath: string;
  export default filePath;
}

declare module '*.svg' {
  const filePath: string;
  export default filePath;
}

declare module '../../public/js/*.js' {
  const filePath: string;
  export default filePath;
}

declare module '../../node_modules/*.js' {
  const filePath: string;
  export default filePath;
}

declare module '../../node_modules/*.css' {
  const filePath: string;
  export default filePath;
}

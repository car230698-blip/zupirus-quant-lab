// Minimal type stub for self-hosted build (Convex cloud backend removed)
export type Id<TableName extends string = string> = string & { __tableName: TableName };
export type TableNames = string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Doc<TableName extends string = string> = Record<string, any> & { _id: Id<TableName>; _creationTime: number };

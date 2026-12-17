import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { Mode, State, Store } from "./workflow.ts";

export function dynamoStore(tableName: string): Store {
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return {
    async read(mode) {
      const result = await client.send(new GetCommand({
        TableName: tableName, Key: { id: mode }, ConsistentRead: true,
      }));
      return result.Item?.state as State | undefined;
    },
    async write(mode: Mode, state: State, previousVersion: number) {
      try {
        await client.send(new PutCommand({
          TableName: tableName, Item: { id: mode, version: state.version, state },
          ConditionExpression: previousVersion === 0 ? "attribute_not_exists(id)" : "#version = :previous",
          ...(previousVersion === 0 ? {} : {
            ExpressionAttributeNames: { "#version": "version" },
            ExpressionAttributeValues: { ":previous": previousVersion },
          }),
        }));
        return true;
      } catch (error) {
        if ((error as Error).name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
  };
}

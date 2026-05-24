export type TokenOrder = "client_id_refresh_token" | "refresh_token_client_id";

export interface EmailAccount {
  email: string;
  password: string;
  clientId: string;
  refreshToken: string;
  sourceLine: number;
}

export interface AccountParseError {
  line: number;
  message: string;
}

export interface ParseEmailAccountsOptions {
  tokenOrder?: TokenOrder;
}

export interface ParseEmailAccountsResult {
  accounts: EmailAccount[];
  errors: AccountParseError[];
}

const expectedMessage = "Expected 邮箱----密码----client_id----refresh_token";

export function parseEmailAccounts(
  input: string,
  options: ParseEmailAccountsOptions = {}
): ParseEmailAccountsResult {
  const tokenOrder = options.tokenOrder ?? "client_id_refresh_token";
  const accounts: EmailAccount[] = [];
  const errors: AccountParseError[] = [];

  input
    .split(/\r?\n/)
    .map((line, index) => ({ raw: line.trim(), line: index + 1 }))
    .filter(({ raw }) => raw.length > 0)
    .forEach(({ raw, line }) => {
      const parts = raw.split("----").map((part) => part.trim());
      if (parts.length !== 4 || parts.some((part) => part.length === 0) || !parts[0].includes("@")) {
        errors.push({ line, message: expectedMessage });
        return;
      }

      const [email, password, third, fourth] = parts;
      const clientId = tokenOrder === "client_id_refresh_token" ? third : fourth;
      const refreshToken = tokenOrder === "client_id_refresh_token" ? fourth : third;

      accounts.push({
        email,
        password,
        clientId,
        refreshToken,
        sourceLine: line
      });
    });

  return { accounts, errors };
}

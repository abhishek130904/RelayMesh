export const registerSchema = {
  body: {
    type: "object",
    required: ["username", "password"],
    additionalProperties: false,
    properties: {
      username: {
        type: "string",
        minLength: 3,
        maxLength: 20,
        pattern: "^[a-zA-Z0-9_]{3,20}$",
      },
      password: {
        type: "string",
        minLength: 10,
        maxLength: 128,
      },
      email: {
        type: "string",
        format: "email",
        maxLength: 254,
      },
    },
  },
} as const;

export const loginSchema = {
  body: {
    type: "object",
    required: ["username", "password"],
    additionalProperties: false,
    properties: {
      username: {
        type: "string",
        minLength: 1,
        maxLength: 254,
      },
      password: {
        type: "string",
        minLength: 1,
        maxLength: 128,
      },
    },
  },
} as const;

export const updateProfileSchema = {
  body: {
    type: "object",
    required: ["displayName"],
    additionalProperties: false,
    properties: {
      displayName: {
        type: "string",
        minLength: 2,
        maxLength: 32,
      },
    },
  },
} as const;

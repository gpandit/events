export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export class ConfigError extends Error {}

export class GatewayError extends Error {}

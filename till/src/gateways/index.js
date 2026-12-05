import {createDemoGateway} from './demo.js';
import {createZiinaGateway} from './ziina.js';

const FACTORIES = {
    demo: createDemoGateway,
    ziina: createZiinaGateway,
};

export function createGateway(config) {
    return FACTORIES[config.gateway](config);
}

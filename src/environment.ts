export interface Environment {
    /**
     * Whether the module is able to directly talk to api.scratch.mit.edu or if a middleman
     * is required due to CORS.
     */
    canAccessScratchAPI: boolean;

    /**
     * Headers used when fetching remote APIs.
     */
    headers: Record<string, string>;
}

const environment: Environment = {
    canAccessScratchAPI: false,
    headers: {}
};

export default environment;

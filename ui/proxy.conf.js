const PROXY_CONFIG = [
    {
        context: ["/api"],
        target: "http://localhost:9001/",
        secure: false,
        changeOrigin: true,
        logLevel: "debug"
    },
    {
        // A pattern: the dev server ignores a function here without a word
        context: ["^[^?]*/\\.well-known/"],
        target: "http://localhost:9001/",
        secure: false,
        changeOrigin: true,
        logLevel: "debug"
    },
    {
        context: ["/onboard/tenant"],
        target: "http://localhost:9001/",
        secure: false,
        changeOrigin: true,
        logLevel: "debug",
        bypass: function (req, res, proxyOptions) {
            if (req.method === 'POST') {
                res.writeHead(200, {'Content-Type': 'application/json'});
                res.end(JSON.stringify({
                    appNames: []
                }));
                return req.url; // answered here, not by the target
            }
        }
    },
    {
        context: ["/offboard/tenant"],
        target: "http://localhost:9001/",
        secure: false,
        changeOrigin: true,
        logLevel: "debug",
        bypass: function (req, res, proxyOptions) {
            if (req.method === 'POST') {
                res.writeHead(200, {'Content-Type': 'application/json'});
                res.end(JSON.stringify({
                    appNames: []
                }));
                return req.url; // answered here, not by the target
            }
        }
    }
];

module.exports = PROXY_CONFIG;

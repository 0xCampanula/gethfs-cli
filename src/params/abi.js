
const NSAbi = [
    "function pointerOf(bytes memory name) public view returns (address)",
    "function resolver(bytes32 node) public view returns (address)",
];

const ResolverAbi = [
    "function webHandler(bytes32 node) external view returns (address)",
    "function text(bytes32 node, string calldata key) external view returns (string memory)",
    "function setText(bytes32 node, string calldata key, string calldata value) external"
];

module.exports = {
    NSAbi,
    ResolverAbi,
}

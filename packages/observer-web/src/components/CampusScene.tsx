import { Canvas } from "@react-three/fiber";
import { OrbitControls, Text } from "@react-three/drei";
import type { WorldSnapshot, ZoneDefinition } from "@training/contracts";

function ZoneFloor({ zone }: { zone: ZoneDefinition }) {
  const width = zone.max.x - zone.min.x;
  const depth = zone.max.y - zone.min.y;
  const centerX = zone.min.x + width / 2;
  const centerZ = zone.min.y + depth / 2;

  return (
    <group position={[centerX, 0, centerZ]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color={zone.color} transparent opacity={0.8} />
      </mesh>
      <Text position={[0, 0.15, 0]} fontSize={1.2} color="#182024" rotation={[-Math.PI / 2, 0, 0]}>
        {zone.name}
      </Text>
    </group>
  );
}

function Environment({ snapshot }: { snapshot: WorldSnapshot }) {
  return (
    <>
      {snapshot.zones.map((zone) => (
        <ZoneFloor key={zone.id} zone={zone} />
      ))}

      {snapshot.items.map((item) => (
        <mesh key={item.id} position={[item.position.x, 0.75, item.position.y]} castShadow>
          <boxGeometry args={[1.1, 1.1, 1.1]} />
          <meshStandardMaterial color={item.status === "processed" ? "#93c572" : "#f6d073"} />
        </mesh>
      ))}

      {snapshot.machines.map((machine) => (
        <mesh key={machine.id} position={[machine.position.x, 1.5, machine.position.y]} castShadow>
          <boxGeometry args={[2.2, 3, 2]} />
          <meshStandardMaterial color={machine.status === "busy" ? "#d65d4b" : "#6e90b6"} />
        </mesh>
      ))}

      {snapshot.hazards.map((hazard) => (
        <mesh key={hazard.id} position={[hazard.position.x, 0.1, hazard.position.y]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[hazard.radius, hazard.radius + 0.6, 32]} />
          <meshBasicMaterial color={hazard.severity === "high" ? "#ff6f3c" : "#ffe082"} transparent opacity={0.85} />
        </mesh>
      ))}

      {snapshot.robots.map((robot) => (
        <group key={robot.id} position={[robot.position.x, 1.1, robot.position.y]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.8, 0.8, 2.2, 24]} />
            <meshStandardMaterial color={robot.faultState === "warning" ? "#ff8f5a" : "#204b7d"} />
          </mesh>
          <mesh position={[0.7, 0.8, 0.7]}>
            <sphereGeometry args={[0.22, 16, 16]} />
            <meshStandardMaterial color={robot.carryingItemId ? "#f8d36b" : "#c7d5e0"} />
          </mesh>
          <Text position={[0, 1.65, 0]} fontSize={0.55} color="#111827">
            {robot.id}
          </Text>
        </group>
      ))}
    </>
  );
}

export function CampusScene({ snapshot }: { snapshot: WorldSnapshot | null }) {
  return (
    <Canvas shadows camera={{ position: [28, 42, 48], fov: 45 }}>
      <color attach="background" args={["#f1ede4"]} />
      <ambientLight intensity={0.85} />
      <directionalLight position={[18, 26, 12]} intensity={1.5} castShadow />
      <gridHelper args={[70, 35, "#687b82", "#d4d8db"]} position={[29, 0.01, 20]} />
      {snapshot ? <Environment snapshot={snapshot} /> : null}
      <OrbitControls target={[29, 0, 20]} maxPolarAngle={Math.PI / 2.2} />
    </Canvas>
  );
}

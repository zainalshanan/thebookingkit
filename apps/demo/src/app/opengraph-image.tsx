import { ImageResponse } from "next/og";

export const alt = "The Booking Kit: the headless booking primitive";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Link preview image for social media and chat apps */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 96,
          background: "#0f0f1a",
          color: "white",
        }}
      >
        <div style={{ display: "flex", fontSize: 40 }}>
          The<span style={{ color: "#e94560" }}>Booking</span>Kit
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 88, marginTop: 40 }}>
          <div style={{ display: "flex" }}>
            Ship<span style={{ color: "#e94560", marginLeft: 24 }}>Bookings</span>,
          </div>
          <div style={{ display: "flex" }}>Not Booking Systems</div>
        </div>
        <div style={{ display: "flex", fontSize: 32, marginTop: 40, color: "#9ca3af" }}>
          Slot engine, Drizzle schema and copy-paste React components
        </div>
      </div>
    ),
    size,
  );
}

import React, { useState, useEffect, useRef } from "react";
import styled from "styled-components";
import ChatInput from "./ChatInput";
import Logout from "./Logout";
import { v4 as uuidv4 } from "uuid";
import axios from "axios";
import { sendMessageRoute, recieveMessageRoute } from "../utils/APIRoutes";
import loader from "../assets/loader.gif";

export default function ChatContainer({ currentChat, socket }) {
  const [messages, setMessages] = useState([]);
  const scrollRef = useRef();
  const [arrivalMessage, setArrivalMessage] = useState(null);
  const containerRef = useRef(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [cursor, setCursor] = useState(null); // { before: Date, beforeId: string }
  const [isPrepending, setIsPrepending] = useState(false);
  const [initialLoading, setInitialLoading] = useState(false);
  const [pagingReady, setPagingReady] = useState(false);

  useEffect(async () => {
    if (!currentChat) return;
    const data = await JSON.parse(
      localStorage.getItem(process.env.REACT_APP_LOCALHOST_KEY)
    );
    // reset state on chat change
    setMessages([]);
    setHasMore(true);
    setCursor(null);
    setPagingReady(false);
    const limit = 50;
    setInitialLoading(true);
    try {
      const response = await axios.post(recieveMessageRoute, {
        from: data._id,
        to: currentChat._id,
        limit,
      });
      const items = response.data.map((m) => ({ ...m, status: "delivered" }));
      setMessages(items);
      if (items.length > 0) {
        const first = items[0];
        setCursor({ before: first.updatedAt, beforeId: first.id });
      }
      setHasMore(items.length === limit);
    } finally {
      setInitialLoading(false);
    }
  }, [currentChat]);

  useEffect(() => {
    const notifyChatOpened = async () => {
      if (currentChat && socket.current) {
        const me = await JSON.parse(
          localStorage.getItem(process.env.REACT_APP_LOCALHOST_KEY)
        )._id;
        // Let server know this chat is active so sender can upgrade 'sent' -> 'delivered'
        socket.current.emit("chat-opened", { from: me, to: currentChat._id });
      }
    };
    notifyChatOpened();
  }, [currentChat]);

  const handleSendMsg = async (msg) => {
    const data = await JSON.parse(
      localStorage.getItem(process.env.REACT_APP_LOCALHOST_KEY)
    );
    const clientId = uuidv4();
    // Optimistic local append with sending status
    setMessages((prev) => [
      ...prev,
      { fromSelf: true, message: msg, status: "sending", clientId },
    ]);
    socket.current.emit("send-msg", {
      to: currentChat._id,
      from: data._id,
      msg,
      clientId,
    }, (ack) => {
      // ACK from server: received (server) and possibly delivered (receiver online)
      setMessages((prev) =>
        prev.map((m) =>
          m.clientId === clientId
            ? { ...m, status: ack && ack.delivered ? "delivered" : "sent" }
            : m
        )
      );
    });
    await axios.post(sendMessageRoute, {
      from: data._id,
      to: currentChat._id,
      message: msg,
    });

    // If REST completed but still marked sending, at least mark as sent
    setMessages((prev) =>
      prev.map((m) => (m.clientId === clientId && m.status === "sending" ? { ...m, status: "sent" } : m))
    );
  };

  useEffect(() => {
    if (socket.current) {
      const onMsg = ({ msg, from, clientId }) => {
        setArrivalMessage({ fromSelf: false, message: msg, clientId });
        socket.current.emit("msg-delivered", { to: from, clientId });
      };
      socket.current.on("msg-recieve", onMsg);
      return () => socket.current.off("msg-recieve", onMsg);
    }
  }, [socket]);

  useEffect(() => {
    arrivalMessage && setMessages((prev) => [...prev, arrivalMessage]);
  }, [arrivalMessage]);

  // Listen for delivery confirmations and chat-delivered upgrades
  useEffect(() => {
    if (!socket.current) return;
    const onDelivered = ({ clientId }) => {
      setMessages((prev) =>
        prev.map((m) => (m.clientId === clientId ? { ...m, status: "delivered" } : m))
      );
    };
    const onChatDelivered = ({ with: userId }) => {
      if (currentChat && currentChat._id === userId) {
        setMessages((prev) =>
          prev.map((m) => (m.fromSelf && m.status === "sent" ? { ...m, status: "delivered" } : m))
        );
      }
    };
    socket.current.on("msg-delivered", onDelivered);
    socket.current.on("chat-delivered", onChatDelivered);
    return () => {
      socket.current.off("msg-delivered", onDelivered);
      socket.current.off("chat-delivered", onChatDelivered);
    };
  }, [currentChat]);

  useEffect(() => {
    if (isPrepending && containerRef.current) {
      // Skip auto-scroll to bottom when prepending
      setIsPrepending(false);
      return;
    }
    if (initialLoading) return;
    // On first load, force-scroll to bottom and enable paging
    if (!pagingReady && containerRef.current) {
      const el = containerRef.current;
      const scrollBottom = () => {
        el.scrollTop = el.scrollHeight;
      };
      // Ensure scroll after layout/paint (and images) with a couple of ticks
      scrollBottom();
      setTimeout(scrollBottom, 0);
      setTimeout(scrollBottom, 50);
      setPagingReady(true);
      return;
    }
    // For new outgoing/incoming messages after init, smooth scroll to bottom
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadMore = async () => {
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    setIsPrepending(true);
    const oldHeight = containerRef.current ? containerRef.current.scrollHeight : 0;
    const data = await JSON.parse(
      localStorage.getItem(process.env.REACT_APP_LOCALHOST_KEY)
    );
    const limit = 50;
    try {
      const resp = await axios.post(recieveMessageRoute, {
        from: data._id,
        to: currentChat._id,
        limit,
        before: cursor.before,
        beforeId: cursor.beforeId,
      });
      const older = resp.data.map((m) => ({ ...m, status: "delivered" }));
      if (older.length > 0) {
        setMessages((prev) => [...older, ...prev]);
        const first = older[0];
        setCursor({ before: first.updatedAt, beforeId: first.id });
        setHasMore(older.length === limit);
      } else {
        setHasMore(false);
      }
    } finally {
      setLoadingMore(false);
      // Maintain scroll position after prepend
      if (containerRef.current) {
        const newHeight = containerRef.current.scrollHeight;
        containerRef.current.scrollTop = newHeight - oldHeight;
      }
    }
  };

  const onScroll = () => {
    if (!containerRef.current) return;
    // Do not trigger pagination during initial load or before we parked at bottom
    if (!pagingReady || initialLoading) return;
    if (containerRef.current.scrollTop < 30) {
      loadMore();
    }
  };

  return (
    <Container>
      <div className="chat-header">
        <div className="user-details">
          <div className="avatar">
            <img
              src={`data:image/svg+xml;base64,${currentChat.avatarImage}`}
              alt=""
            />
          </div>
          <div className="username">
            <h3>{currentChat.username}</h3>
          </div>
        </div>
        <Logout />
      </div>
      <div className="chat-messages" ref={containerRef} onScroll={onScroll}>
        {loadingMore && (
          <div className="loading loading-top">
            <img src={loader} alt="loading" />
          </div>
        )}
        {initialLoading && messages.length === 0 && (
          <div className="loading loading-center">
            <img src={loader} alt="loading" />
          </div>
        )}
        {messages.map((message) => {
          return (
            <div ref={scrollRef} key={uuidv4()}>
              <div
                className={`message ${
                  message.fromSelf ? "sended" : "recieved"
                }`}
              >
                <div className="content ">
                  <p>
                    {message.message}
                    {message.fromSelf && (
                      <span className="status">
                        {message.status === "delivered"
                          ? " ✓✓"
                          : message.status === "sent"
                          ? " ✓"
                          : message.status === "sending"
                          ? " …"
                          : ""}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <ChatInput handleSendMsg={handleSendMsg} />
    </Container>
  );
}

const Container = styled.div`
  display: grid;
  grid-template-rows: 10% 80% 10%;
  gap: 0.1rem;
  overflow: hidden;
  @media screen and (min-width: 720px) and (max-width: 1080px) {
    grid-template-rows: 15% 70% 15%;
  }
  .chat-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 2rem;
    .user-details {
      display: flex;
      align-items: center;
      gap: 1rem;
      .avatar {
        img {
          height: 3rem;
        }
      }
      .username {
        h3 {
          color: white;
        }
      }
    }
  }
  .chat-messages {
    padding: 1rem 2rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    overflow: auto;
    position: relative;
    &::-webkit-scrollbar {
      width: 0.2rem;
      &-thumb {
        background-color: #ffffff39;
        width: 0.1rem;
        border-radius: 1rem;
      }
    }
    .loading {
      display: flex;
      justify-content: center;
      align-items: center;
      img {
        height: 2rem;
      }
    }
    .loading-top {
      padding: 0.5rem 0;
    }
    .loading-center {
      position: absolute;
      inset: 0;
      background: transparent;
      pointer-events: none;
    }
    .message {
      display: flex;
      align-items: center;
      .content {
        max-width: 40%;
        overflow-wrap: break-word;
        padding: 1rem;
        font-size: 1.1rem;
        border-radius: 1rem;
        color: #d1d1d1;
        .status {
          margin-left: 0.35rem;
          opacity: 0.8;
          font-size: 0.95rem;
        }
        @media screen and (min-width: 720px) and (max-width: 1080px) {
          max-width: 70%;
        }
      }
    }
    .sended {
      justify-content: flex-end;
      .content {
        background-color: #4f04ff21;
      }
    }
    .recieved {
      justify-content: flex-start;
      .content {
        background-color: #9900ff20;
      }
    }
  }
`;

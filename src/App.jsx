// App.jsx
import React, { useState, useEffect, useRef, useCallback } from "react";
import "./App.css";

// Components
const Logo = () => (
  <div className="logo">
    <div className="logo-icon">🤖</div>
    <div className="logo-text">Meeting AI</div>
  </div>
);

const MeetingItem = ({ name, isSelected, onToggle }) => (
  <button
    className={`meeting-btn ${isSelected ? "selected" : ""}`}
    onClick={() => onToggle(name)}
  >
    <div className="meeting-icon">📄</div>
    <span className="meeting-name">{name}</span>
  </button>
);

const UploadZone = ({ onFileSelect, file, isDragging, setIsDragging }) => {
  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files.length) onFileSelect(files[0]);
  };

  return (
    <div
      className={`upload-zone ${isDragging ? "dragover" : ""}`}
      onClick={() => document.getElementById("file-input").click()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="upload-icon">{file ? "📄" : "☁️"}</div>
      <div className="upload-text">
        {file ? file.name : "Drop file here or click to browse"}
      </div>
      <div className="upload-hint">
        {file
          ? "Click to change file"
          : "Supports PDF, TXT, MP3, WAV (Max 100MB)"}
      </div>
    </div>
  );
};

const ChatMessage = ({ type, content }) => {
  const formatContent = (text) => {
    return text
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/• (.*)/g, "<li>$1</li>")
      .replace(/(🎯|✅|⏰|❓|👥|💡|📋)/g, '<span class="emoji">$1</span>')
      .replace(/\n/g, "<br/>");
  };

  return (
    <div className={`bubble ${type}`}>
      {type === "ai" ? (
        <div
          className="message-content formatted"
          dangerouslySetInnerHTML={{ __html: formatContent(content) }}
        />
      ) : (
        <div className="message-content">{content}</div>
      )}
    </div>
  );
};

const Loader = () => (
  <div className="loader active">
    <div className="loader-dots">
      <div className="loader-dot"></div>
      <div className="loader-dot"></div>
      <div className="loader-dot"></div>
    </div>
    <span>Processing your request...</span>
  </div>
);

// Main App Component
function App() {
  // State
  const [meetings, setMeetings] = useState([]);
  const [selectedMeetings, setSelectedMeetings] = useState(new Set());
  const [file, setFile] = useState(null);
  const [meetingName, setMeetingName] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");
  const [question, setQuestion] = useState("");
  const [chatHistory, setChatHistory] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef(null);
  const chatContainerRef = useRef(null);

  // Load meetings on mount
  useEffect(() => {
    loadMeetings();
  }, []);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop =
        chatContainerRef.current.scrollHeight;
    }
  }, [chatHistory]);

  // Fetch meetings from server
  const loadMeetings = async () => {
    try {
      const res = await fetch("/meetings");
      const data = await res.json();
      setMeetings(data.meetings || []);
    } catch (error) {
      console.error("Failed to load meetings:", error);
      setUploadStatus("Failed to load meetings");
    }
  };

  // Toggle meeting selection
  const toggleMeeting = useCallback((name) => {
    setSelectedMeetings((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(name)) {
        newSet.delete(name);
      } else {
        newSet.add(name);
      }
      return newSet;
    });
  }, []);

  // Handle file selection
  const handleFileSelect = (selectedFile) => {
    setFile(selectedFile);
    setUploadStatus("");
  };

  // Upload meeting
  const uploadMeeting = async () => {
    if (!file) {
      setUploadStatus("Please select a file first");
      return;
    }

    setUploadStatus("Uploading...");
    const formData = new FormData();
    formData.append("file", file);
    formData.append("meetingName", meetingName || file.name);

    try {
      const res = await fetch("/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      setUploadStatus(data.message || "Upload successful");
      setFile(null);
      setMeetingName("");
      await loadMeetings();
    } catch (error) {
      console.error("Upload failed:", error);
      setUploadStatus("Upload failed");
    }
  };

  // Send question to AI
  const sendRequest = async (questionText, isSummarize = false) => {
    if (selectedMeetings.size === 0) {
      alert("Please select at least one meeting");
      return;
    }

    setIsLoading(true);
    setChatHistory((prev) => [
      ...prev,
      { type: "user", content: questionText },
    ]);

    try {
      const res = await fetch("/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: questionText,
          summarize: isSummarize,
          meetingName: Array.from(selectedMeetings),
        }),
      });

      const data = await res.json();

      setChatHistory((prev) => [
        ...prev,
        {
          type: "ai",
          content: data.answer || "No answer received",
        },
      ]);
    } catch (error) {
      console.error("Request failed:", error);
      setChatHistory((prev) => [
        ...prev,
        {
          type: "ai",
          content: "Error: Failed to get response",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  // Ask question handler
  const askQuestion = () => {
    if (!question.trim()) return;
    sendRequest(question, false);
    setQuestion("");
  };

  // Summarize handler
  const summarizeMeeting = () => {
    sendRequest("Summarize this meeting", true);
  };

  // Handle Enter key in textarea
  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      askQuestion();
    }
  };

  return (
    <div className="app">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <Logo />
          <div className="sidebar-subtitle">Intelligent Meeting Analysis</div>
        </div>

        <div className="section-title">Your Meetings</div>

        <div className="meeting-list">
          {meetings.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">📂</div>
              <div className="empty-title">No meetings yet</div>
              <div>Upload your first meeting to get started</div>
            </div>
          ) : (
            meetings.map((meeting) => (
              <MeetingItem
                key={meeting}
                name={meeting}
                isSelected={selectedMeetings.has(meeting)}
                onToggle={toggleMeeting}
              />
            ))
          )}
        </div>

        <div className="upload-section">
          <div className="section-title">Upload New</div>
          <UploadZone
            onFileSelect={handleFileSelect}
            file={file}
            isDragging={isDragging}
            setIsDragging={setIsDragging}
          />
          <div className="upload-hint">
            {file ? "Click to change" : "PDF, TXT, MP3, WAV, M4A (Max 50MB)"}
          </div>
          <input
            type="file"
            id="file-input"
            ref={fileInputRef}
            className="file-input"
            accept=".pdf,.txt,.mp3,.wav,.m4a,.ogg,.webm,audio/*"
            onChange={(e) => handleFileSelect(e.target.files[0])}
          />
          <input
            type="text"
            className="meeting-name-input"
            placeholder="Meeting Name (optional)"
            value={meetingName}
            onChange={(e) => setMeetingName(e.target.value)}
          />
          <button className="upload-btn" onClick={uploadMeeting}>
            <span>📤</span>
            <span>Upload & Analyze</span>
          </button>
          {uploadStatus && (
            <p
              className={`upload-status ${uploadStatus.includes("failed") ? "error" : "success"}`}
            >
              {uploadStatus}
            </p>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="content">
        <div className="content-header">
          <h1 className="page-title">Ask Anything</h1>
          <p className="page-subtitle">
            Select meetings from the sidebar and ask questions or request
            summaries
          </p>
          {selectedMeetings.size > 0 && (
            <div className="selected-count">
              <span>📋</span>
              <span>
                {selectedMeetings.size} meeting
                {selectedMeetings.size !== 1 ? "s" : ""} selected
              </span>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <div className="card-title-icon">💬</div>
              AI Chat
            </div>
          </div>

          <textarea
            className="question-input"
            placeholder="Type your question here... (e.g., What were the action items discussed?)"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
          />

          <div className="input-actions">
            <button className="ask-btn" onClick={askQuestion}>
              <span>✨</span>
              <span>Ask Question</span>
            </button>
            <button className="summary-btn" onClick={summarizeMeeting}>
              <span>📝</span>
              <span>Summarize</span>
            </button>
          </div>

          {isLoading && <Loader />}

          <div className="chat-container" ref={chatContainerRef}>
            {chatHistory.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">💡</div>
                <div className="empty-title">Start the conversation</div>
                <div>Ask a question about your selected meetings</div>
              </div>
            ) : (
              chatHistory.map((msg, index) => (
                <ChatMessage
                  key={index}
                  type={msg.type}
                  content={msg.content}
                />
              ))
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;

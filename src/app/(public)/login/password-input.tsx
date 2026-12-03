"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export function PasswordInput() {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input id="password" name="password" type={visible ? "text" : "password"} required
        autoComplete="current-password" className="input !pr-12" placeholder="••••••••" dir="ltr" />
      <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2"
        aria-label="نمایش گذرواژه" aria-pressed={visible} aria-controls="password" onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={19} aria-hidden /> : <Eye size={19} aria-hidden />}
      </button>
    </div>
  );
}

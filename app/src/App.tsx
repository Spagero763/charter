import { AnimatePresence, motion } from "framer-motion";
import { Route, Routes, useLocation } from "react-router-dom";
import Shell from "./components/Shell";
import Auditor from "./pages/Auditor";
import Deposit from "./pages/Deposit";
import FundPage from "./pages/Fund";
import How from "./pages/How";
import Redeem from "./pages/Redeem";
import { useFund } from "./hooks/useFund";
import { useWallet } from "./hooks/useWallet";

export default function App() {
  const location = useLocation();
  const fundState = useFund();
  const walletState = useWallet();

  return (
    <Shell fund={fundState.fund} wallet={walletState}>
      <AnimatePresence mode="wait">
        <motion.div
          key={location.pathname}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          <Routes location={location}>
            <Route path="/" element={<FundPage {...fundState} />} />
            <Route path="/deposit" element={<Deposit fund={fundState.fund} refresh={fundState.refresh} wallet={walletState} />} />
            <Route path="/redeem" element={<Redeem fund={fundState.fund} refresh={fundState.refresh} wallet={walletState} />} />
            <Route path="/auditor" element={<Auditor fund={fundState.fund} />} />
            <Route path="/how" element={<How fund={fundState.fund} />} />
          </Routes>
        </motion.div>
      </AnimatePresence>
    </Shell>
  );
}

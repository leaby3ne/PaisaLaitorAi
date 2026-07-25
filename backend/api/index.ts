import "dotenv/config";
import app from "./app.js ";

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`Habla Real backend corriendo en http://localhost:${PORT}`);
}); 